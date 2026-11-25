import { eq, sql } from 'drizzle-orm';
import { env } from '../config/env.js';
import { hashPassword } from '../lib/security.js';
import { db } from './client.js';
import { users } from './schema.js';

/**
 * Makes sure the administrator defined by SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD exists.
 * Lets platforms without shell access (e.g. Render free plan) bootstrap the app, and lets the
 * owner add a new admin just by changing SEED_ADMIN_EMAIL.
 *
 * - No user with that email → a new ACTIVE admin is created.
 * - The user exists and is already an admin → nothing changes (the password is never overwritten).
 * - The user exists as a regular user → promoted only if there is no admin at all yet.
 *
 * Returns the email of the created/promoted admin, or null when nothing was done.
 */
export async function ensureInitialAdmin(): Promise<string | null> {
  const email = env.SEED_ADMIN_EMAIL;
  const password = env.SEED_ADMIN_PASSWORD;
  if (!email || !password) return null;

  const [existing] = await db.select().from(users).where(sql`lower(${users.email}) = ${email}`);
  if (existing) {
    if (existing.role === 'ADMIN') return null;
    const [anyAdmin] = await db.select({ id: users.id }).from(users).where(eq(users.role, 'ADMIN')).limit(1);
    if (anyAdmin) {
      console.warn(`⚠️  SEED_ADMIN_EMAIL ${email} belongs to a regular user: it was not promoted to admin.`);
      return null;
    }
    await db
      .update(users)
      .set({ role: 'ADMIN', status: 'ACTIVE', adminId: null, passwordHash: await hashPassword(password) })
      .where(eq(users.id, existing.id));
    return email;
  }

  await db.insert(users).values({
    email,
    passwordHash: await hashPassword(password),
    firstName: env.SEED_ADMIN_FIRST_NAME,
    lastName: env.SEED_ADMIN_LAST_NAME,
    role: 'ADMIN',
    status: 'ACTIVE',
  });
  return email;
}
