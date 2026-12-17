import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { setPushSender, type PushPayload, type PushTarget } from '../src/lib/push.js';
import { app, createActiveUser, createAdmin, createSuperadmin } from './helpers.js';

const as = (token: string) => ({ Authorization: `Bearer ${token}` });
const pushes: { target: PushTarget; payload: PushPayload }[] = [];
let n = 0;

async function register(firstName = 'Nuria') {
  const email = `self${++n}-${Date.now()}@test.dev`;
  const res = await request(app).post('/api/auth/register').send({ email, password: 'Secreta123', firstName, acceptTerms: true }).expect(201);
  return { email, id: res.body.user.id as string, token: res.body.accessToken as string };
}

describe('adding registered accounts to the tutoring', () => {
  afterEach(() => {
    pushes.length = 0;
  });

  it('the instructor adds a self-registered account and its linked account', async () => {
    setPushSender({ send: async (target, payload) => (pushes.push({ target, payload }), 'ok') });
    const instructor = await createAdmin();
    const a = await register('Nuria');
    const b = await register('Pablo');
    await request(app).post('/api/push/subscriptions').set(as(b.token)).send({ endpoint: `https://push.example.com/${b.id}`, keys: { p256dh: 'p', auth: 'a' } });
    // Linked accounts
    const req1 = await request(app).post('/api/couple/requests').set(as(a.token)).send({ email: b.email }).expect(201);
    await request(app).post(`/api/couple/requests/${req1.body.couple.id}/accept`).set(as(b.token)).expect(200);

    // Creating the address again tells the instructor to add it instead
    const invite = await request(app).post('/api/admin/users').set(as(instructor.token)).send({ email: a.email, firstName: 'X', locale: 'es', password: 'Secret123' }).expect(409);
    expect(invite.body.error.code).toBe('USER_EXISTS_UNASSIGNED');

    const claim = await request(app).post('/api/admin/users/claim').set(as(instructor.token)).send({ email: a.email.toUpperCase() }).expect(200);
    expect(claim.body.user.adminId).toBe(instructor.user.id);
    const me = await request(app).get('/api/auth/me').set(as(b.token));
    expect(me.body.user.adminId).toBe(instructor.user.id);
    expect(pushes.find((p) => p.target.endpoint.endsWith(b.id))?.payload).toMatchObject({ url: '/consent' });

    // Now they must sign the consent; the instructor lists both
    expect((await request(app).get('/api/consent').set(as(a.token))).body.required).toBe(true);
    const list = await request(app).get('/api/admin/users').set(as(instructor.token));
    expect(list.body.users).toHaveLength(2);

    // Already taken: another instructor cannot steal them, and the answer reveals nothing
    const other = await createAdmin();
    const steal = await request(app).post('/api/admin/users/claim').set(as(other.token)).send({ email: a.email }).expect(404);
    expect(steal.body.error.code).toBe('USER_NOT_AVAILABLE');
    expect((await request(app).post('/api/admin/users/claim').set(as(other.token)).send({ email: 'nadie@test.dev' })).body.error.code).toBe('USER_NOT_AVAILABLE');
    expect((await request(app).post('/api/admin/users/claim').set(as(instructor.token)).send({ email: a.email })).body.error.code).toBe('ALREADY_YOURS');
  });

  it('only instructors claim; users and other roles cannot be claimed', async () => {
    const sa = await createSuperadmin();
    const instructor = await createAdmin();
    const free = await register();
    await request(app).post('/api/admin/users/claim').set(as(sa.token)).send({ email: free.email }).expect(403);
    await request(app).post('/api/admin/users/claim').set(as(free.token)).send({ email: free.email }).expect(403);
    await request(app).post('/api/admin/users/claim').set(as(instructor.token)).send({ email: sa.email }).expect(404);
    const assigned = await createActiveUser(instructor.token);
    await request(app).post('/api/admin/users/claim').set(as(instructor.token)).send({ email: assigned.email }).expect(409);
  });
});
