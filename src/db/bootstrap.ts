import { eq, sql } from 'drizzle-orm';
import { env } from '../config/env.js';
import { hashPassword } from '../lib/security.js';
import { db } from './client.js';
import { users } from './schema.js';

/**
 * Creates the first administrator from SEED_ADMIN_* variables when there is no admin yet.
 * Lets platforms without shell access (e.g. Render free plan) bootstrap the app.
 * Returns the email of the created admin, or null when nothing was done.
 */
export async function ensureInitialAdmin(): Promise<string | null> {
  const email = env.SEED_ADMIN_EMAIL;
  const password = env.SEED_ADMIN_PASSWORD;
  if (!email || !password) return null;

  const [admin] = await db.select({ id: users.id }).from(users).where(eq(users.role, 'ADMIN')).limit(1);
  if (admin) return null;

  const [existing] = await db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${email}`);
  if (existing) {
    await db.update(users).set({ role: 'ADMIN', status: 'ACTIVE', passwordHash: await hashPassword(password) }).where(eq(users.id, existing.id));
  } else {
    await db.insert(users).values({
      email,
      passwordHash: await hashPassword(password),
      firstName: env.SEED_ADMIN_FIRST_NAME,
      lastName: env.SEED_ADMIN_LAST_NAME,
      role: 'ADMIN',
      status: 'ACTIVE',
    });
  }
  return email;
}
