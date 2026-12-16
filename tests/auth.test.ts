import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { db } from '../src/db/client.js';
import { users } from '../src/db/schema.js';
import { app, createActiveUser, createAdmin, lastLinkToken, outbox } from './helpers.js';

describe('auth & account creation', () => {
  it('rejects invalid credentials', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'nobody@test.dev', password: 'x' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('staff creates an active account with an initial password and a welcome email without it', async () => {
    const admin = await createAdmin();
    const create = (body: object) => request(app).post('/api/admin/users').set('Authorization', `Bearer ${admin.token}`).send(body);
    // The initial password is required and must be strong
    expect((await create({ email: 'maria@test.dev', firstName: 'María' })).status).toBe(400);
    expect((await create({ email: 'maria@test.dev', firstName: 'María', password: 'short' })).status).toBe(400);

    const res = await create({ email: 'Maria@Test.dev', firstName: 'María', locale: 'en', password: 'Secret123' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ emailSent: true, user: { email: 'maria@test.dev', status: 'ACTIVE', role: 'USER', adminId: admin.user.id } });

    const mail = outbox.at(-1)!;
    expect(mail.to).toBe('maria@test.dev');
    expect(mail.subject).toBe('Your Lifecycle account is ready');
    expect(mail.text).toContain('/login');
    expect(mail.text).not.toContain('Secret123');

    // Signs in at once: no invitation links any more
    const login = await request(app).post('/api/auth/login').send({ email: 'maria@test.dev', password: 'Secret123' });
    expect(login.status).toBe(200);
    expect(login.body.user).toMatchObject({ status: 'ACTIVE' });
    await request(app).get('/api/auth/invitations/whatever').expect(404);
  });

  it('rejects duplicated emails', async () => {
    const admin = await createAdmin();
    const send = () =>
      request(app).post('/api/admin/users').set('Authorization', `Bearer ${admin.token}`).send({ email: 'dup@test.dev', firstName: 'D', password: 'Secret123' });
    expect((await send()).status).toBe(201);
    expect((await send()).status).toBe(409);
  });

  it('old pending accounts (never completed invitation) are activated by resetting the password', async () => {
    await db.insert(users).values({ email: 'old@test.dev', firstName: 'Old', status: 'PENDING' });
    await request(app).post('/api/auth/forgot-password').send({ email: 'old@test.dev' }).expect(202);
    const token = lastLinkToken('reset-password');
    await request(app).post('/api/auth/reset-password').send({ token, password: 'NewPass123' }).expect(200);
    const login = await request(app).post('/api/auth/login').send({ email: 'old@test.dev', password: 'NewPass123' }).expect(200);
    expect(login.body.user.status).toBe('ACTIVE');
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
