import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app, createActiveUser, createAdmin } from './helpers.js';

describe('own account (privacy)', () => {
  it('exports all the user data', async () => {
    const admin = await createAdmin();
    const user = await createActiveUser(admin.token);
    const auth = { Authorization: `Bearer ${user.token}` };
    await request(app).put('/api/observations/2026-05-01').set(auth).send({ bleeding: 'HEAVY', notes: 'n' }).expect(200);
    const res = await request(app).get('/api/auth/me/export').set(auth).expect(200);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="lifecycle-/);
    expect(res.body.profile.email).toBe(user.email);
    expect(res.body.observations).toEqual([expect.objectContaining({ date: '2026-05-01', bleeding: 'HEAVY', notes: 'n' })]);
    expect(res.body.observations[0].userId).toBeUndefined();
  });

  it('deletes the account and its data after confirming the password', async () => {
    const admin = await createAdmin();
    const user = await createActiveUser(admin.token);
    const auth = { Authorization: `Bearer ${user.token}` };
    await request(app).put('/api/observations/2026-05-01').set(auth).send({}).expect(200);
    const wrong = await request(app).delete('/api/auth/me').set(auth).send({ password: 'nope' });
    expect(wrong.body.error.code).toBe('INVALID_CURRENT_PASSWORD');
    await request(app).delete('/api/auth/me').set(auth).send({ password: 'User12345' }).expect(204);
    await request(app).post('/api/auth/login').send({ email: user.email, password: 'User12345' }).expect(401);
    const list = await request(app).get('/api/admin/users').set('Authorization', `Bearer ${admin.token}`);
    expect(list.body.users).toEqual([]);
  });

  it('does not let an admin delete their own account', async () => {
    const admin = await createAdmin();
    const res = await request(app).delete('/api/auth/me').set('Authorization', `Bearer ${admin.token}`).send({ password: 'Admin1234' });
    expect(res.status).toBe(403);
  });
});
