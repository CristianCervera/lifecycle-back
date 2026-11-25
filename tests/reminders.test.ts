import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { isReminderDue, localNow } from '../src/domain/reminders.js';
import { setPushSender, type PushPayload, type PushResult, type PushTarget } from '../src/lib/push.js';
import { runDueReminders } from '../src/modules/reminders/service.js';
import { app, createActiveUser, createAdmin } from './helpers.js';

const sent: { target: PushTarget; payload: PushPayload }[] = [];
let nextResult: PushResult = 'ok';

const sub = (n: number) => ({ endpoint: `https://push.example.com/send/device-${n}-${Math.random()}`, keys: { p256dh: 'BPkey', auth: 'authkey' } });

async function userWithDevice() {
  const admin = await createAdmin();
  const user = await createActiveUser(admin.token);
  const auth = { Authorization: `Bearer ${user.token}` };
  const s = sub(1);
  await request(app).post('/api/push/subscriptions').set(auth).send(s).expect(201);
  return { ...user, auth, sub: s };
}

describe('time zone helpers', () => {
  it('computes local date and time', () => {
    const now = new Date('2026-03-10T22:30:00Z');
    expect(localNow('Europe/Madrid', now)).toEqual({ date: '2026-03-10', time: '23:30' });
    expect(localNow('Asia/Tokyo', now)).toEqual({ date: '2026-03-11', time: '07:30' });
    expect(localNow('America/Mexico_City', now)).toEqual({ date: '2026-03-10', time: '16:30' });
  });

  it('decides when a reminder is due', () => {
    const r = { enabled: true, time: '21:00', lastSentOn: null };
    expect(isReminderDue(r, { date: '2026-03-10', time: '20:59' })).toBe(false);
    expect(isReminderDue(r, { date: '2026-03-10', time: '21:00' })).toBe(true);
    expect(isReminderDue(r, { date: '2026-03-10', time: '23:40' })).toBe(true);
    expect(isReminderDue({ ...r, lastSentOn: '2026-03-10' }, { date: '2026-03-10', time: '22:00' })).toBe(false);
    expect(isReminderDue({ ...r, enabled: false }, { date: '2026-03-10', time: '22:00' })).toBe(false);
  });
});

describe('reminders API', () => {
  beforeEach(() => {
    sent.length = 0;
    nextResult = 'ok';
    setPushSender({ send: async (target, payload) => (sent.push({ target, payload }), nextResult) });
  });

  it('returns the VAPID public key and stores settings', async () => {
    const user = await userWithDevice();
    const key = await request(app).get('/api/push/public-key').set(user.auth).expect(200);
    expect(key.body.publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    const again = await request(app).get('/api/push/public-key').set(user.auth);
    expect(again.body.publicKey).toBe(key.body.publicKey);

    const def = await request(app).get('/api/reminders').set(user.auth);
    expect(def.body).toMatchObject({ enabled: false, time: '20:00', devices: 1 });

    const saved = await request(app).put('/api/reminders').set(user.auth).send({ enabled: true, time: '08:15', timeZone: 'America/Bogota' });
    expect(saved.body).toMatchObject({ enabled: true, time: '08:15', timeZone: 'America/Bogota' });

    await request(app).put('/api/reminders').set(user.auth).send({ enabled: true, time: '25:00', timeZone: 'Europe/Madrid' }).expect(400);
    await request(app).put('/api/reminders').set(user.auth).send({ enabled: true, time: '20:00', timeZone: 'Mars/Base' }).expect(400);
  });

  it('sends a localized test notification to every device', async () => {
    const user = await userWithDevice();
    await request(app).post('/api/push/subscriptions').set(user.auth).send(sub(2)).expect(201);
    const res = await request(app).post('/api/reminders/test').set(user.auth).expect(200);
    expect(res.body.delivered).toBe(2);
    expect(sent[0]!.payload.body).toMatch(/notificaciones funcionan/);
  });

  it('sends the daily reminder once, only if today is not recorded', async () => {
    const user = await userWithDevice();
    await request(app).put('/api/reminders').set(user.auth).send({ enabled: true, time: '21:00', timeZone: 'Europe/Madrid' });

    await runDueReminders(new Date('2026-03-10T19:59:00Z')); // 20:59 in Madrid
    expect(sent.filter((s) => s.target.endpoint === user.sub.endpoint)).toHaveLength(0);
    sent.length = 0;
    await runDueReminders(new Date('2026-03-10T20:05:00Z')); // 21:05
    const mine = sent.filter((s) => s.target.endpoint === user.sub.endpoint);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.payload).toMatchObject({ url: '/log/2026-03-10', tag: 'daily-reminder' });

    sent.length = 0;
    await runDueReminders(new Date('2026-03-10T21:00:00Z'));
    expect(sent.filter((s) => s.target.endpoint === user.sub.endpoint)).toHaveLength(0); // already sent today

    // Next day, already charted → no reminder
    await request(app).put('/api/observations/2026-03-11').set(user.auth).send({ sensation: 'DRY' }).expect(200);
    sent.length = 0;
    await runDueReminders(new Date('2026-03-11T20:30:00Z'));
    expect(sent.filter((s) => s.target.endpoint === user.sub.endpoint)).toHaveLength(0);
  });

  it('deletes subscriptions the push service reports as gone', async () => {
    const user = await userWithDevice();
    nextResult = 'gone';
    await request(app).post('/api/reminders/test').set(user.auth).expect(200);
    const settings = await request(app).get('/api/reminders').set(user.auth);
    expect(settings.body.devices).toBe(0);
  });

  it('unsubscribes a device', async () => {
    const user = await userWithDevice();
    await request(app).delete('/api/push/subscriptions').set(user.auth).send({ endpoint: user.sub.endpoint }).expect(204);
    expect((await request(app).get('/api/reminders').set(user.auth)).body.devices).toBe(0);
  });
});

describe('internal cron endpoint', () => {
  afterEach(() => {
    env.CRON_SECRET = undefined;
  });

  it('is hidden without CRON_SECRET and requires the secret', async () => {
    await request(app).post('/api/internal/reminders/run').expect(404);
    env.CRON_SECRET = 'a-long-cron-secret-value';
    await request(app).post('/api/internal/reminders/run').expect(401);
    await request(app).post('/api/internal/reminders/run').set('Authorization', 'Bearer wrong').expect(401);
    const ok = await request(app).post('/api/internal/reminders/run').set('Authorization', 'Bearer a-long-cron-secret-value').expect(200);
    expect(ok.body).toHaveProperty('sent');
  });
});
