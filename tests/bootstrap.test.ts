import { eq } from 'drizzle-orm';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { db } from '../src/db/client.js';
import { ensureInitialAdmin } from '../src/db/bootstrap.js';
import { users } from '../src/db/schema.js';
import { app } from './helpers.js';

describe('ensureInitialAdmin', () => {
  it('does nothing without SEED_ADMIN_* variables', async () => {
    env.SEED_ADMIN_EMAIL = undefined;
    env.SEED_ADMIN_PASSWORD = undefined;
    expect(await ensureInitialAdmin()).toBeNull();
  });

  it('creates the first admin once', async () => {
    env.SEED_ADMIN_EMAIL = 'boss@test.dev';
    env.SEED_ADMIN_PASSWORD = 'Boss12345';
    expect(await ensureInitialAdmin()).toBe('boss@test.dev');
    expect(await ensureInitialAdmin()).toBeNull();
    const rows = await db.select().from(users).where(eq(users.role, 'ADMIN'));
    expect(rows).toHaveLength(1);
    const login = await request(app).post('/api/auth/login').send({ email: 'boss@test.dev', password: 'Boss12345' });
    expect(login.body.user.role).toBe('ADMIN');
  });
});
