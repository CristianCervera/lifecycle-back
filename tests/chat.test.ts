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
    expect(pushes.find((p) => p.target.endpoint === endpoint)?.payload).toMatchObject({ body: 'Hoy he notado algo distinto', url: `/admin/messages/${user.id}` });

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
    const created = await request(app).post('/api/admin/users').set(as(sa.token)).send({ email: `solo${Math.random()}@test.dev`, firstName: 'Solo', password: 'Secret123' });
    const accept = await request(app).post('/api/auth/login').send({ email: created.body.user.email, password: 'Secret123' });
    expect(created.body.user.adminId).toBeNull();
    const conv = await request(app).get('/api/chat').set(as(accept.body.accessToken));
    expect(conv.body.instructor).toBeNull();
    const res = await request(app).post('/api/chat').set(as(accept.body.accessToken)).send({ body: 'hola' });
    expect(res.body.error.code).toBe('NO_INSTRUCTOR');
  });

  it('the instructor inbox lists every person, linked accounts together, newest first', async () => {
    const instructor = await createAdmin();
    const other = await createAdmin();
    const sa = await createSuperadmin();
    const quiet = await createActiveUser(instructor.token);
    const ana = await createActiveUser(instructor.token);
    const luis = await createActiveUser(instructor.token);
    const bea = await createActiveUser(instructor.token);
    await createActiveUser(other.token);

    // Ana and Luis share Ana's chart (one conversation)
    await request(app).post('/api/couple/requests').set(as(ana.token)).send({ email: luis.email });
    const incoming = await request(app).get('/api/couple').set(as(luis.token));
    await request(app).post(`/api/couple/requests/${incoming.body.incoming[0].id}/accept`).set(as(luis.token)).expect(200);

    await request(app).post('/api/chat').set(as(luis.token)).send({ body: 'Hola desde Luis' }).expect(201);
    await new Promise((r) => setTimeout(r, 5));
    await request(app).post(`/api/admin/users/${bea.id}/chat`).set(as(instructor.token)).send({ body: 'x'.repeat(200) }).expect(201);

    const { body } = await request(app).get('/api/admin/chat/conversations').set(as(instructor.token)).expect(200);
    expect(body.conversations).toHaveLength(3);
    const [first, second, third] = body.conversations;
    expect(first).toMatchObject({ id: bea.id, userId: bea.id, unread: 0, lastMessage: { mine: true, fromUser: null } });
    expect(first.lastMessage.body.length).toBe(138);
    expect(second).toMatchObject({ id: ana.id, userId: ana.id, unread: 1, lastMessage: { body: 'Hola desde Luis', mine: false, fromUser: 'Lucía' } });
    expect(second.people.map((p: { id: string }) => p.id)).toEqual([ana.id, luis.id]);
    expect(third).toMatchObject({ id: quiet.id, unread: 0, lastMessage: null });

    // Other instructors see none of these; a superadmin only the ones with messages
    const others = await request(app).get('/api/admin/chat/conversations').set(as(other.token));
    expect(others.body.conversations.map((c: { id: string }) => c.id)).not.toContain(ana.id);
    const bySuper = await request(app).get('/api/admin/chat/conversations').set(as(sa.token));
    const ids = bySuper.body.conversations.map((c: { id: string }) => c.id);
    expect(ids).toEqual(expect.arrayContaining([ana.id, bea.id]));
    expect(ids).not.toContain(quiet.id);
    await request(app).get('/api/admin/chat/conversations').set(as(ana.token)).expect(403);
  });
});
