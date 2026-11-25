import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app, createActiveUser, createAdmin, lastLinkToken, outbox } from './helpers.js';

describe('auth & invitations', () => {
  it('rejects invalid credentials', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'nobody@test.dev', password: 'x' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('lets an admin invite a user who then completes the registration', async () => {
    const admin = await createAdmin();
    const res = await request(app)
      .post('/api/admin/users')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ email: 'Maria@Test.dev', firstName: 'María', locale: 'en' });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: 'maria@test.dev', status: 'PENDING', role: 'USER', adminId: admin.user.id });

    const mail = outbox.at(-1)!;
    expect(mail.to).toBe('maria@test.dev');
    expect(mail.subject).toBe('You have been invited to Lifecycle');

    // Pending users cannot log in yet
    const early = await request(app).post('/api/auth/login').send({ email: 'maria@test.dev', password: 'Secret123' });
    expect(early.status).toBe(401);

    const token = lastLinkToken('invite');
    const info = await request(app).get(`/api/auth/invitations/${token}`);
    expect(info.body).toMatchObject({ email: 'maria@test.dev', firstName: 'María' });

    const weak = await request(app).post(`/api/auth/invitations/${token}/accept`).send({ password: 'short' });
    expect(weak.status).toBe(400);

    const accept = await request(app)
      .post(`/api/auth/invitations/${token}/accept`)
      .send({ password: 'Secret123', lastName: 'López' });
    expect(accept.status).toBe(200);
    expect(accept.body.user).toMatchObject({ status: 'ACTIVE', lastName: 'López' });
    expect(accept.headers['set-cookie']?.[0]).toMatch(/lc_rt=.*HttpOnly/);

    const reused = await request(app).post(`/api/auth/invitations/${token}/accept`).send({ password: 'Secret123' });
    expect(reused.status).toBe(410);

    const login = await request(app).post('/api/auth/login').send({ email: 'maria@test.dev', password: 'Secret123' });
    expect(login.status).toBe(200);
    expect(login.body.accessToken).toBeTypeOf('string');
  });

  it('rejects duplicated emails', async () => {
    const admin = await createAdmin();
    const send = () =>
      request(app).post('/api/admin/users').set('Authorization', `Bearer ${admin.token}`).send({ email: 'dup@test.dev', firstName: 'D' });
    expect((await send()).status).toBe(201);
    expect((await send()).status).toBe(409);
  });

  it('rotates refresh tokens and detects reuse', async () => {
    const admin = await createAdmin();
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: admin.email, password: 'Admin1234' }).expect(200);
    const first = await agent.post('/api/auth/refresh').expect(200);
    const oldCookie = first.request.cookies;
    expect(first.body.accessToken).toBeTypeOf('string');
    await agent.post('/api/auth/refresh').expect(200);
    // Replaying an already rotated token fails
    const replay = await request(app).post('/api/auth/refresh').set('Cookie', oldCookie);
    expect(replay.status).toBe(401);
  });

  it('resets the password through an emailed link', async () => {
    const admin = await createAdmin();
    const user = await createActiveUser(admin.token);
    await request(app).post('/api/auth/forgot-password').send({ email: user.email }).expect(202);
    expect(outbox.at(-1)!.subject).toBe('Restablece tu contraseña de Lifecycle');
    const token = lastLinkToken('reset-password');
    await request(app).post('/api/auth/reset-password').send({ token, password: 'NewPass123' }).expect(200);
    await request(app).post('/api/auth/login').send({ email: user.email, password: 'NewPass123' }).expect(200);
    await request(app).post('/api/auth/reset-password').send({ token, password: 'Again1234' }).expect(400);
  });

  it('updates the profile language', async () => {
    const admin = await createAdmin();
    const user = await createActiveUser(admin.token);
    const res = await request(app).patch('/api/auth/me').set('Authorization', `Bearer ${user.token}`).send({ locale: 'en' });
    expect(res.body.user.locale).toBe('en');
  });
});
