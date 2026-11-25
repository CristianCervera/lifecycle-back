import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { db } from '../src/db/client.js';
import { purgeUsersIfRequested } from '../src/db/maintenance.js';
import { observations, users } from '../src/db/schema.js';
import { app, createActiveUser, createAdmin } from './helpers.js';

describe('purgeUsersIfRequested', () => {
  it('does nothing without the variable', async () => {
    env.PURGE_USERS_EXCEPT = undefined;
    expect(await purgeUsersIfRequested()).toBeNull();
  });

  it('aborts when the kept email is not an active admin', async () => {
    const admin = await createAdmin();
    const user = await createActiveUser(admin.token);
    env.PURGE_USERS_EXCEPT = user.email;
    expect(await purgeUsersIfRequested()).toBeNull();
    env.PURGE_USERS_EXCEPT = 'nobody@test.dev';
    expect(await purgeUsersIfRequested()).toBeNull();
    expect((await db.select().from(users)).length).toBeGreaterThanOrEqual(2);
  });

  it('deletes everyone else once, with their data', async () => {
    const keep = await createAdmin();
    const other = await createAdmin();
    const user = await createActiveUser(other.token);
    await request(app).put('/api/observations/2026-05-01').set('Authorization', `Bearer ${user.token}`).send({}).expect(200);

    env.PURGE_USERS_EXCEPT = keep.email.toUpperCase();
    const result = await purgeUsersIfRequested();
    expect(result!.deleted).toBeGreaterThanOrEqual(2);
    const remaining = await db.select().from(users);
    expect(remaining.map((u) => u.email)).toEqual([keep.email]);
    expect(await db.select().from(observations)).toEqual([]);
    await request(app).post('/api/auth/login').send({ email: keep.email, password: 'Admin1234' }).expect(200);

    // A user created afterwards survives a restart with the variable still set
    const later = await createActiveUser((await request(app).post('/api/auth/login').send({ email: keep.email, password: 'Admin1234' })).body.accessToken);
    expect(await purgeUsersIfRequested()).toBeNull();
    expect((await db.select().from(users)).map((u) => u.email)).toContain(later.email);
  });
});
