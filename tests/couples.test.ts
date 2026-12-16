import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { runDueReminders } from '../src/modules/reminders/service.js';
import { setPushSender } from '../src/lib/push.js';
import { app, createActiveUser, createAdmin, outbox } from './helpers.js';

const as = (token: string) => ({ Authorization: `Bearer ${token}` });

async function twoUsers() {
  const admin = await createAdmin();
  const ana = await createActiveUser(admin.token);
  const luis = await createActiveUser(admin.token);
  return { admin, ana, luis };
}

describe('couples sharing one chart', () => {
  it('request → accept → both see and edit the same chart → unlink', async () => {
    const { admin, ana, luis } = await twoUsers();
    // Luis had his own (test) record before linking
    await request(app).put('/api/observations/2026-06-01').set(as(luis.token)).send({ notes: 'mine' }).expect(200);

    const sent = await request(app)
      .post('/api/couple/requests')
      .set(as(ana.token))
      .send({ email: luis.email.toUpperCase(), relationship: 'MARRIED', chartOwner: 'ME' });
    expect(sent.status).toBe(201);
    expect(sent.body.couple).toMatchObject({ status: 'PENDING', isRequester: true, ownsChart: true, relationship: 'MARRIED' });
    expect(outbox.at(-1)!.to).toBe(luis.email);
    expect(outbox.at(-1)!.subject).toMatch(/quiere compartir su gráfica/);

    const incoming = await request(app).get('/api/couple').set(as(luis.token));
    expect(incoming.body.couple).toBeNull();
    expect(incoming.body.incoming[0]).toMatchObject({ relationship: 'MARRIED', ownsChart: false, partner: { email: ana.email } });

    const accepted = await request(app).post(`/api/couple/requests/${incoming.body.incoming[0].id}/accept`).set(as(luis.token));
    expect(accepted.body.couple).toMatchObject({ status: 'ACCEPTED', ownsChart: false });

    // Ana charts, Luis sees it; Luis records intercourse on the same chart, Ana sees it
    await request(app).put('/api/observations/2026-06-02').set(as(ana.token)).send({ bleeding: 'HEAVY' }).expect(200);
    await request(app).put('/api/observations/2026-06-03').set(as(luis.token)).send({ sensation: 'DRY', intercourse: true }).expect(200);
    for (const who of [ana, luis]) {
      const { body } = await request(app).get('/api/observations?from=2026-06-01&to=2026-06-30').set(as(who.token));
      expect(body.observations.map((o: { date: string }) => o.date)).toEqual(['2026-06-02', '2026-06-03']);
    }

    // Each member keeps a private conversation with their instructor
    await request(app).post(`/api/admin/users/${luis.id}/chat`).set(as(admin.token)).send({ body: 'Bien registrado, Luis' }).expect(201);
    expect((await request(app).get('/api/chat').set(as(luis.token))).body.messages[0].body).toBe('Bien registrado, Luis');
    expect((await request(app).get('/api/chat').set(as(ana.token))).body.messages).toEqual([]);

    // The instructor sees the partner and the shared chart in both user pages
    const detail = await request(app).get(`/api/admin/users/${luis.id}`).set(as(admin.token));
    expect(detail.body.partner).toMatchObject({ email: ana.email, relationship: 'MARRIED', sharesTheirChart: true });
    const luisCycles = await request(app).get(`/api/admin/users/${luis.id}/cycles?today=2026-06-03`).set(as(admin.token));
    expect(luisCycles.body.cycles[0].startDate).toBe('2026-06-02');

    // Unlink: the chart stays with Ana, Luis gets his own records back
    await request(app).delete('/api/couple').set(as(luis.token)).expect(204);
    const anaObs = await request(app).get('/api/observations?from=2026-06-01&to=2026-06-30').set(as(ana.token));
    expect(anaObs.body.observations).toHaveLength(2);
    const luisObs = await request(app).get('/api/observations?from=2026-06-01&to=2026-06-30').set(as(luis.token));
    expect(luisObs.body.observations.map((o: { notes: string }) => o.notes)).toEqual(['mine']);
  });

  it('validates requests', async () => {
    const { ana, luis } = await twoUsers();
    const send = (token: string, email: string) =>
      request(app).post('/api/couple/requests').set(as(token)).send({ email, relationship: 'PARTNER', chartOwner: 'PARTNER' });
    expect((await send(ana.token, 'nobody@test.dev')).body.error.code).toBe('PARTNER_NOT_FOUND');
    expect((await send(ana.token, ana.email)).body.error.code).toBe('PARTNER_IS_SELF');
    expect((await send(ana.token, luis.email)).status).toBe(201);
    expect((await send(ana.token, luis.email)).body.error.code).toBe('ALREADY_IN_COUPLE');

    // Only the receiver can accept; the requester can cancel
    const { body } = await request(app).get('/api/couple').set(as(luis.token));
    await request(app).post(`/api/couple/requests/${body.incoming[0].id}/accept`).set(as(ana.token)).expect(404);
    await request(app).delete('/api/couple').set(as(ana.token)).expect(204);
    expect((await request(app).get('/api/couple').set(as(luis.token))).body.incoming).toEqual([]);
  });

  it('the shared chart is the partner’s when chosen, and declining leaves everything as it was', async () => {
    const { ana, luis } = await twoUsers();
    await request(app).post('/api/couple/requests').set(as(luis.token)).send({ email: ana.email, relationship: 'PARTNER', chartOwner: 'PARTNER' });
    const { body } = await request(app).get('/api/couple').set(as(ana.token));
    expect(body.incoming[0]).toMatchObject({ ownsChart: true });
    await request(app).post(`/api/couple/requests/${body.incoming[0].id}/decline`).set(as(ana.token)).expect(204);
    expect((await request(app).get('/api/couple').set(as(luis.token))).body.couple).toBeNull();
  });

  it('a reminder is not sent if the partner already recorded the day', async () => {
    const { ana, luis } = await twoUsers();
    const sent: string[] = [];
    setPushSender({ send: async (t) => (sent.push(t.endpoint), 'ok') });
    await request(app).post('/api/couple/requests').set(as(ana.token)).send({ email: luis.email, relationship: 'PARTNER', chartOwner: 'ME' });
    const { body } = await request(app).get('/api/couple').set(as(luis.token));
    await request(app).post(`/api/couple/requests/${body.incoming[0].id}/accept`).set(as(luis.token));
    const endpoint = `https://push.example.com/luis-${Math.random()}`;
    await request(app).post('/api/push/subscriptions').set(as(luis.token)).send({ endpoint, keys: { p256dh: 'p', auth: 'a' } });
    await request(app).put('/api/reminders').set(as(luis.token)).send({ enabled: true, time: '21:00', timeZone: 'Europe/Madrid' });
    await request(app).put('/api/observations/2026-07-10').set(as(ana.token)).send({}).expect(200);
    await runDueReminders(new Date('2026-07-10T20:30:00Z'));
    expect(sent).not.toContain(endpoint);
  });
});
