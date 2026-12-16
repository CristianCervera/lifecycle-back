import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { todayIso } from '../src/domain/dates.js';
import { app, createActiveUser, createAdmin, outbox } from './helpers.js';

describe('admin supervision', () => {
  it('forbids regular users from admin endpoints', async () => {
    const admin = await createAdmin();
    const user = await createActiveUser(admin.token);
    const res = await request(app).get('/api/admin/users').set('Authorization', `Bearer ${user.token}`);
    expect(res.status).toBe(403);
  });

  it('only shows users assigned to the admin', async () => {
    const a = await createAdmin();
    const b = await createAdmin();
    const user = await createActiveUser(a.token);

    const listA = await request(app).get('/api/admin/users').set('Authorization', `Bearer ${a.token}`);
    expect(listA.body.users.map((u: { id: string }) => u.id)).toEqual([user.id]);

    const listB = await request(app).get('/api/admin/users').set('Authorization', `Bearer ${b.token}`);
    expect(listB.body.users).toEqual([]);
    expect((await request(app).get(`/api/admin/users/${user.id}/cycles`).set('Authorization', `Bearer ${b.token}`)).status).toBe(404);
  });

  it('supervises charts, chats and manages accounts', async () => {
    const admin = await createAdmin();
    const user = await createActiveUser(admin.token);
    const asAdmin = { Authorization: `Bearer ${admin.token}` };
    const asUser = { Authorization: `Bearer ${user.token}` };
    const today = todayIso();

    await request(app).put(`/api/observations/${today}`).set(asUser).send({ bleeding: 'HEAVY' }).expect(200);

    const list = await request(app).get(`/api/admin/users?today=${today}`).set(asAdmin);
    expect(list.body.users[0]).toMatchObject({ lastObservation: today, currentCycle: { day: 1, todayStamp: 'RED' } });

    const stats = await request(app).get(`/api/admin/stats?today=${today}`).set(asAdmin);
    expect(stats.body).toMatchObject({ totalUsers: 1, activeUsers: 1, chartingThisWeek: 1 });

    const cycles = await request(app).get(`/api/admin/users/${user.id}/cycles`).set(asAdmin);
    expect(cycles.body.cycles).toHaveLength(1);

    await request(app)
      .post(`/api/admin/users/${user.id}/chat`)
      .set(asAdmin)
      .send({ body: 'Great charting! Remember to note the sensation.', date: today })
      .expect(201);
    const conv = await request(app).get('/api/chat').set(asUser);
    expect(conv.body.messages[0]).toMatchObject({ body: 'Great charting! Remember to note the sensation.', readAt: null, mine: false, date: today });
    await request(app).post('/api/chat/read').set(asUser).expect(204);

    await request(app).patch(`/api/admin/users/${user.id}`).set(asAdmin).send({ status: 'DISABLED' }).expect(200);
    const login = await request(app).post('/api/auth/login').send({ email: user.email, password: 'User12345' });
    expect(login.body.error.code).toBe('ACCOUNT_DISABLED');

    await request(app).delete(`/api/admin/users/${user.id}`).set(asAdmin).expect(204);
    expect((await request(app).get(`/api/admin/users/${user.id}`).set(asAdmin)).status).toBe(404);
  });

  it('staff sets a new password for their user (closing their sessions)', async () => {
    const admin = await createAdmin();
    const asAdmin = { Authorization: `Bearer ${admin.token}` };
    const user = await createActiveUser(admin.token);
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: user.email, password: 'User12345' }).expect(200);
    await request(app).patch(`/api/admin/users/${user.id}`).set(asAdmin).send({ password: 'weak' }).expect(400);
    await request(app).patch(`/api/admin/users/${user.id}`).set(asAdmin).send({ password: 'Nueva1234' }).expect(200);
    await request(app).post('/api/auth/login').send({ email: user.email, password: 'User12345' }).expect(401);
    await request(app).post('/api/auth/login').send({ email: user.email, password: 'Nueva1234' }).expect(200);
    await agent.post('/api/auth/refresh').expect(401);
    await request(app).post(`/api/admin/users/${user.id}/resend-invitation`).set(asAdmin).expect(404);
  });
});
