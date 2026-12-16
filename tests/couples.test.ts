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

describe('linked accounts sharing one chart, instructor and chat', () => {
  it('request → accept → both see and edit the same chart → unlink', async () => {
    const { admin, ana, luis } = await twoUsers();
    // Both had records: the shared chart is the requester's (Ana)
    await request(app).put('/api/observations/2026-05-20').set(as(ana.token)).send({ notes: 'ana' }).expect(200);
    await request(app).put('/api/observations/2026-06-01').set(as(luis.token)).send({ notes: 'mine' }).expect(200);

    const sent = await request(app).post('/api/couple/requests').set(as(ana.token)).send({ email: luis.email.toUpperCase() });
    expect(sent.status).toBe(201);
    expect(sent.body.couple).toMatchObject({ status: 'PENDING', isRequester: true, ownsChart: true });
    expect(sent.body.couple.relationship).toBeUndefined();
    expect(outbox.at(-1)!.to).toBe(luis.email);
    expect(outbox.at(-1)!.subject).toMatch(/quiere vincular su cuenta con la tuya/);

    const incoming = await request(app).get('/api/couple').set(as(luis.token));
    expect(incoming.body.couple).toBeNull();
    expect(incoming.body.incoming[0]).toMatchObject({ ownsChart: false, partner: { email: ana.email } });

    const accepted = await request(app).post(`/api/couple/requests/${incoming.body.incoming[0].id}/accept`).set(as(luis.token));
    expect(accepted.body.couple).toMatchObject({ status: 'ACCEPTED', ownsChart: false });

    // Ana charts, Luis sees it; Luis records intercourse on the same chart, Ana sees it
    await request(app).put('/api/observations/2026-06-02').set(as(ana.token)).send({ bleeding: 'HEAVY' }).expect(200);
    await request(app).put('/api/observations/2026-06-03').set(as(luis.token)).send({ sensation: 'DRY', intercourse: true }).expect(200);
    for (const who of [ana, luis]) {
      const { body } = await request(app).get('/api/observations?from=2026-06-01&to=2026-06-30').set(as(who.token));
      expect(body.observations.map((o: { date: string }) => o.date)).toEqual(['2026-06-02', '2026-06-03']);
    }

    // ONE shared conversation with the same instructor: each one writes as themselves
    await request(app).post('/api/chat').set(as(ana.token)).send({ body: 'Hola, soy Ana' }).expect(201);
    await request(app).post('/api/chat').set(as(luis.token)).send({ body: 'Y yo Luis' }).expect(201);
    await request(app).post(`/api/admin/users/${luis.id}/chat`).set(as(admin.token)).send({ body: 'Hola a los dos' }).expect(201);
    for (const who of [ana, luis]) {
      const { body } = await request(app).get('/api/chat').set(as(who.token));
      expect(body.messages.map((m: { body: string }) => m.body)).toEqual(['Hola, soy Ana', 'Y yo Luis', 'Hola a los dos']);
      expect(body.messages.filter((m: { mine: boolean }) => m.mine)).toHaveLength(1);
      expect(body.instructor).toMatchObject({ id: admin.user.id });
    }
    const asInstructor = await request(app).get(`/api/admin/users/${ana.id}/chat`).set(as(admin.token));
    expect(asInstructor.body.messages.map((m: { sender: { id: string } }) => m.sender.id)).toEqual([ana.id, luis.id, admin.user.id]);
    // Reading by one member does not mark the other member's messages as read by the instructor
    await request(app).post('/api/chat/read').set(as(luis.token)).expect(204);
    expect((await request(app).get('/api/admin/chat/unread').set(as(admin.token))).body.total).toBe(2);
    expect((await request(app).get('/api/chat/unread').set(as(ana.token))).body.total).toBe(0);

    // The instructor sees the partner and the shared chart in both user pages
    const detail = await request(app).get(`/api/admin/users/${luis.id}`).set(as(admin.token));
    expect(detail.body.linkedAccount).toMatchObject({ email: ana.email, sharesTheirChart: true });
    const luisCycles = await request(app).get(`/api/admin/users/${luis.id}/cycles?today=2026-06-03`).set(as(admin.token));
    expect(luisCycles.body.cycles[0].startDate).toBe('2026-06-02');

    // Unlink: the chart stays with Ana, Luis gets his own records back
    await request(app).delete('/api/couple').set(as(luis.token)).expect(204);
    const anaObs = await request(app).get('/api/observations?from=2026-06-01&to=2026-06-30').set(as(ana.token));
    expect(anaObs.body.observations).toHaveLength(2); // June (her May record is outside the range)
    const luisObs = await request(app).get('/api/observations?from=2026-06-01&to=2026-06-30').set(as(luis.token));
    expect(luisObs.body.observations.map((o: { notes: string }) => o.notes)).toEqual(['mine']);
  });

  it('validates requests', async () => {
    const { ana, luis } = await twoUsers();
    const send = (token: string, email: string) =>
      request(app).post('/api/couple/requests').set(as(token)).send({ email, });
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

  it('the shared chart is the one with records, and declining leaves everything as it was', async () => {
    const { ana, luis } = await twoUsers();
    await request(app).put('/api/observations/2026-06-01').set(as(ana.token)).send({}).expect(200);
    await request(app).post('/api/couple/requests').set(as(luis.token)).send({ email: ana.email });
    const { body } = await request(app).get('/api/couple').set(as(ana.token));
    expect(body.incoming[0]).toMatchObject({ ownsChart: true });
    await request(app).post(`/api/couple/requests/${body.incoming[0].id}/decline`).set(as(ana.token)).expect(204);
    expect((await request(app).get('/api/couple').set(as(luis.token))).body.couple).toBeNull();
  });

  it('linked accounts end up with the same instructor and their conversations are merged', async () => {
    const instructorA = await createAdmin();
    const instructorB = await createAdmin();
    const ana = await createActiveUser(instructorA.token);
    const luis = await createActiveUser(instructorB.token);
    await request(app).put('/api/observations/2026-06-01').set(as(ana.token)).send({}).expect(200);
    await request(app).post(`/api/admin/users/${luis.id}/chat`).set(as(instructorB.token)).send({ body: 'Mensaje antiguo a Luis' }).expect(201);

    await request(app).post('/api/couple/requests').set(as(luis.token)).send({ email: ana.email });
    const { body } = await request(app).get('/api/couple').set(as(ana.token));
    await request(app).post(`/api/couple/requests/${body.incoming[0].id}/accept`).set(as(ana.token)).expect(200);

    // Ana keeps the chart → her instructor (A) is now Luis's instructor too
    const listA = await request(app).get('/api/admin/users').set(as(instructorA.token));
    expect(listA.body.users.map((u: { id: string }) => u.id).sort()).toEqual([ana.id, luis.id].sort());
    expect((await request(app).get('/api/admin/users').set(as(instructorB.token))).body.users).toEqual([]);
    const chat = await request(app).get('/api/chat').set(as(ana.token));
    expect(chat.body.messages.map((m: { body: string }) => m.body)).toEqual(['Mensaje antiguo a Luis']);
  });

  it('a reminder is not sent if the partner already recorded the day', async () => {
    const { ana, luis } = await twoUsers();
    const sent: string[] = [];
    setPushSender({ send: async (t) => (sent.push(t.endpoint), 'ok') });
    await request(app).post('/api/couple/requests').set(as(ana.token)).send({ email: luis.email });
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
