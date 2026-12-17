import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app, createAdmin, createSuperadmin } from './helpers.js';

const as = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('open sign-up', () => {
  it('anyone can create a user account and start using the app', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ acceptTerms: true, email: '  Nueva@Test.dev ', password: 'Secreta123', firstName: 'Nuria', lastName: 'Soler', locale: 'en' })
      .expect(201);
    expect(res.body.user).toMatchObject({ email: 'nueva@test.dev', role: 'USER', status: 'ACTIVE', adminId: null, locale: 'en' });
    expect(res.headers['set-cookie']?.[0]).toMatch(/lc_rt=/);
    await request(app).get('/api/auth/me').set(as(res.body.accessToken)).expect(200);
    // Without an instructor no consent is required
    expect((await request(app).get('/api/consent').set(as(res.body.accessToken))).body.required).toBe(false);
    // Can log in again
    await request(app).post('/api/auth/login').send({ email: 'nueva@test.dev', password: 'Secreta123' }).expect(200);
    // The acceptance of the legal texts is recorded (and exported with the person's data)
    const exported = await request(app).get('/api/auth/me/export').set(as(res.body.accessToken)).expect(200);
    expect(exported.body.legal).toMatchObject({ termsVersion: '2026-12-17' });
    expect(new Date(exported.body.legal.termsAcceptedAt).getTime()).toBeGreaterThan(Date.now() - 60_000);

    // The superadmin finds them to assign an instructor
    const sa = await createSuperadmin();
    const list = await request(app).get('/api/admin/users').set(as(sa.token));
    expect(list.body.users.some((u: { email: string }) => u.email === 'nueva@test.dev')).toBe(true);
  });

  it('rejects taken emails, weak passwords and role escalation', async () => {
    await request(app).post('/api/auth/register').send({ acceptTerms: true, email: 'dup@test.dev', password: 'Secreta123', firstName: 'A' }).expect(201);
    const dup = await request(app).post('/api/auth/register').send({ acceptTerms: true, email: 'DUP@test.dev', password: 'Secreta123', firstName: 'B' }).expect(409);
    expect(dup.body.error.code).toBe('EMAIL_IN_USE');
    await request(app).post('/api/auth/register').send({ acceptTerms: true, email: 'weak@test.dev', password: '123', firstName: 'A' }).expect(400);
    // Without accepting the terms there is no account
    await request(app).post('/api/auth/register').send({ email: 'noterms@test.dev', password: 'Secreta123', firstName: 'A' }).expect(400);
    await request(app).post('/api/auth/register').send({ acceptTerms: false, email: 'noterms@test.dev', password: 'Secreta123', firstName: 'A' }).expect(400);
    await request(app).post('/api/auth/register').send({ acceptTerms: true, email: 'noname@test.dev', password: 'Secreta123' }).expect(400);
    const sneaky = await request(app).post('/api/auth/register').send({ acceptTerms: true, email: 'boss@test.dev', password: 'Secreta123', firstName: 'A', role: 'SUPERADMIN', adminId: null }).expect(201);
    expect(sneaky.body.user.role).toBe('USER');
  });

  it('an address created by staff cannot be registered again', async () => {
    const instructor = await createAdmin();
    await request(app).post('/api/admin/users').set(as(instructor.token)).send({ email: 'creada@test.dev', firstName: 'Eva', locale: 'es', password: 'Secret123' }).expect(201);
    const res = await request(app).post('/api/auth/register').send({ acceptTerms: true, email: 'creada@test.dev', password: 'Secreta123', firstName: 'Eva' }).expect(409);
    expect(res.body.error.code).toBe('EMAIL_IN_USE');
  });
});
