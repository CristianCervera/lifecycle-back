import { eq } from 'drizzle-orm';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { db } from '../src/db/client.js';
import { ensureSuperadmin } from '../src/db/bootstrap.js';
import { users } from '../src/db/schema.js';
import { app, createActiveUser, createAdmin } from './helpers.js';

const login = (email: string, password: string) => request(app).post('/api/auth/login').send({ email, password });

describe('ensureSuperadmin', () => {
  it('does nothing without SEED_ADMIN_* variables', async () => {
    env.SEED_ADMIN_EMAIL = undefined;
    env.SEED_ADMIN_PASSWORD = undefined;
    expect(await ensureSuperadmin()).toBeNull();
  });

  it('creates the superadmin once and never overwrites its password', async () => {
    env.SEED_ADMIN_EMAIL = 'boss@test.dev';
    env.SEED_ADMIN_PASSWORD = 'Boss12345';
    expect(await ensureSuperadmin()).toBe('boss@test.dev');
    expect(await ensureSuperadmin()).toBeNull();
    env.SEED_ADMIN_PASSWORD = 'Other12345';
    expect(await ensureSuperadmin()).toBeNull();
    expect((await login('boss@test.dev', 'Boss12345')).body.user.role).toBe('SUPERADMIN');
  });

  it('promotes an existing admin keeping its password', async () => {
    const admin = await createAdmin();
    env.SEED_ADMIN_EMAIL = admin.email;
    env.SEED_ADMIN_PASSWORD = 'Ignored123';
    expect(await ensureSuperadmin()).toBe(admin.email);
    expect((await login(admin.email, 'Admin1234')).body.user.role).toBe('SUPERADMIN');
  });

  it('does not promote a regular user when a superadmin exists', async () => {
    const admin = await createAdmin();
    const user = await createActiveUser(admin.token);
    env.SEED_ADMIN_EMAIL = user.email;
    env.SEED_ADMIN_PASSWORD = 'Hijack1234';
    expect(await ensureSuperadmin()).toBeNull();
    const [row] = await db.select().from(users).where(eq(users.email, user.email));
    expect(row!.role).toBe('USER');
  });
});
