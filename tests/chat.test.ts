import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { setPushSender, type PushPayload, type PushTarget } from '../src/lib/push.js';
import { app, createActiveUser, createAdmin, createSuperadmin } from './helpers.js';

const as = (token: string) => ({ Authorization: `Bearer ${token}` });
const pushes: { target: PushTarget; payload: PushPayload }[] = [];

describe('chat between a user and their instructor', () => {
  afterEach(() => {
    pushes.length = 0;
  });

  it('both write, read and see unread counters', async () => {
    setPushSender({ send: async (target, payload) => (pushes.push({ target, payload }), 'ok') });
    const instructor = await createAdmin();
    const user = await createActiveUser(instructor.token);

    const empty = await request(app).get('/api/chat').set(as(user.token));
    expect(empty.body).toMatchObject({ instructor: { id: instructor.user.id, firstName: 'Ana' }, messages: [] });

    // The instructor gets a push when the user writes
    const endpoint = `https://push.example.com/instr-${Math.random()}`;
    await request(app).post('/api/push/subscriptions').set(as(instructor.token)).send({ endpoint, keys: { p256dh: 'p', auth: 'a' } });
    await request(app).post('/api/chat').set(as(user.token)).send({ body: '  Hoy he notado algo distinto  ' }).expect(201);
    await new Promise((r) => setTimeout(r, 50));
    expect(pushes.find((p) => p.target.endpoint === endpoint)?.payload).toMatchObject({ body: 'Hoy he notado algo distinto', url: `/admin/users/${user.id}` });

    // Instructor side: counters and conversation
    expect((await request(app).get('/api/admin/chat/unread').set(as(instructor.token))).body.total).toBe(1);
    const list = await request(app).get('/api/admin/users').set(as(instructor.token));
    expect(list.body.users[0].unreadMessages).toBe(1);
    const conv = await request(app).get(`/api/admin/users/${user.id}/chat`).set(as(instructor.token));
    expect(conv.body.messages[0]).toMatchObject({ body: 'Hoy he notado algo distinto', mine: false, sender: { id: user.id } });
    await request(app).post(`/api/admin/users/${user.id}/chat/read`).set(as(instructor.token)).expect(204);
    expect((await request(app).get('/api/admin/chat/unread').set(as(instructor.token))).body.total).toBe(0);

    // The instructor answers about a day of the chart
    await request(app).post(`/api/admin/users/${user.id}/chat`).set(as(instructor.token)).send({ body: 'Cuéntame más', date: '2026-03-01' }).expect(201);
    expect((await request(app).get('/api/chat/unread').set(as(user.token))).body.total).toBe(1);
    const mine = await request(app).get('/api/chat').set(as(user.token));
    expect(mine.body.messages.map((m: { mine: boolean }) => m.mine)).toEqual([true, false]);
    expect(mine.body.messages[1]).toMatchObject({ date: '2026-03-01', sender: { role: 'ADMIN' } });
    await request(app).post('/api/chat/read').set(as(user.token)).expect(204);
    expect((await request(app).get('/api/chat/unread').set(as(user.token))).body.total).toBe(0);

    // Only the author can delete a message
    await request(app).delete(`/api/chat/messages/${mine.body.messages[1].id}`).set(as(user.token)).expect(404);
    await request(app).delete(`/api/chat/messages/${mine.body.messages[0].id}`).set(as(user.token)).expect(204);
  });

  it('only the user’s instructor (or a superadmin) can read the conversation', async () => {
    const instructor = await createAdmin();
    const other = await createAdmin();
    const sa = await createSuperadmin();
    const user = await createActiveUser(instructor.token);
    await request(app).post('/api/chat').set(as(user.token)).send({ body: 'privado' }).expect(201);
    await request(app).get(`/api/admin/users/${user.id}/chat`).set(as(other.token)).expect(404);
    await request(app).post(`/api/admin/users/${user.id}/chat`).set(as(other.token)).send({ body: 'hola' }).expect(404);
    const bySuper = await request(app).get(`/api/admin/users/${user.id}/chat`).set(as(sa.token)).expect(200);
    expect(bySuper.body.messages[0].body).toBe('privado');
    await request(app).post('/api/chat').set(as(user.token)).send({ body: '   ' }).expect(400);
  });

  it('without an instructor the chat is not available', async () => {
    const sa = await createSuperadmin();
    const created = await request(app).post('/api/admin/users').set(as(sa.token)).send({ email: `solo${Math.random()}@test.dev`, firstName: 'Solo' });
    // Accept the invitation to get a session
    const { lastLinkToken } = await import('./helpers.js');
    const accept = await request(app).post(`/api/auth/invitations/${lastLinkToken('invite')}/accept`).send({ password: 'Secret123' });
    expect(created.body.user.adminId).toBeNull();
    const conv = await request(app).get('/api/chat').set(as(accept.body.accessToken));
    expect(conv.body.instructor).toBeNull();
    const res = await request(app).post('/api/chat').set(as(accept.body.accessToken)).send({ body: 'hola' });
    expect(res.body.error.code).toBe('NO_INSTRUCTOR');
  });
});
