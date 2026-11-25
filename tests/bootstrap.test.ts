import { eq } from 'drizzle-orm';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { db } from '../src/db/client.js';
import { ensureInitialAdmin } from '../src/db/bootstrap.js';
import { users } from '../src/db/schema.js';
import { app, createActiveUser, createAdmin } from './helpers.js';

const login = (email: string, password: string) => request(app).post('/api/auth/login').send({ email, password });

describe('ensureInitialAdmin', () => {
  it('does nothing without SEED_ADMIN_* variables', async () => {
    env.SEED_ADMIN_EMAIL = undefined;
    env.SEED_ADMIN_PASSWORD = undefined;
    expect(await ensureInitialAdmin()).toBeNull();
  });

  it('creates the admin once and never overwrites its password', async () => {
    env.SEED_ADMIN_EMAIL = 'boss@test.dev';
    env.SEED_ADMIN_PASSWORD = 'Boss12345';
    expect(await ensureInitialAdmin()).toBe('boss@test.dev');
    expect(await ensureInitialAdmin()).toBeNull();

    env.SEED_ADMIN_PASSWORD = 'Other12345';
    expect(await ensureInitialAdmin()).toBeNull();
    expect((await login('boss@test.dev', 'Boss12345')).body.user.role).toBe('ADMIN');
  });

  it('creates a new admin when SEED_ADMIN_EMAIL changes', async () => {
    env.SEED_ADMIN_EMAIL = 'new-boss@test.dev';
    env.SEED_ADMIN_PASSWORD = 'NewBoss123';
    expect(await ensureInitialAdmin()).toBe('new-boss@test.dev');
    expect((await login('new-boss@test.dev', 'NewBoss123')).body.user.role).toBe('ADMIN');
    // The previous admin keeps working
    expect((await login('boss@test.dev', 'Boss12345')).status).toBe(200);
  });

  it('does not promote a regular user when an admin already exists', async () => {
    const admin = await createAdmin();
    const user = await createActiveUser(admin.token);
    env.SEED_ADMIN_EMAIL = user.email;
    env.SEED_ADMIN_PASSWORD = 'Hijack1234';
    expect(await ensureInitialAdmin()).toBeNull();
    const [row] = await db.select().from(users).where(eq(users.email, user.email));
    expect(row!.role).toBe('USER');
  });
});
