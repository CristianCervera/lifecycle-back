import { eq, sql } from 'drizzle-orm';
import { env } from '../config/env.js';
import { hashPassword } from '../lib/security.js';
import { db } from './client.js';
import { users } from './schema.js';

/**
 * Makes sure the account defined by SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD is a SUPERADMIN.
 * Lets platforms without shell access (e.g. Render free plan) bootstrap the app.
 *
 * - No user with that email → a new ACTIVE superadmin is created.
 * - Existing SUPERADMIN → nothing changes (the password is never overwritten).
 * - Existing ADMIN → promoted to SUPERADMIN (keeps its password).
 * - Existing regular USER → promoted only if there is no superadmin yet.
 *
 * Returns the email when something was created or promoted, otherwise null.
 */
export async function ensureSuperadmin(): Promise<string | null> {
  const email = env.SEED_ADMIN_EMAIL;
  const password = env.SEED_ADMIN_PASSWORD;
  if (!email || !password) return null;

  const [existing] = await db.select().from(users).where(sql`lower(${users.email}) = ${email}`);
  if (existing) {
    if (existing.role === 'SUPERADMIN') return null;
    if (existing.role === 'USER') {
      const [anySuper] = await db.select({ id: users.id }).from(users).where(eq(users.role, 'SUPERADMIN')).limit(1);
      if (anySuper) {
        console.warn(`⚠️  SEED_ADMIN_EMAIL ${email} belongs to a regular user: it was not promoted.`);
        return null;
      }
    }
    await db
      .update(users)
      .set({
        role: 'SUPERADMIN',
        status: 'ACTIVE',
        adminId: null,
        ...(existing.role === 'USER' || !existing.passwordHash ? { passwordHash: await hashPassword(password) } : {}),
      })
      .where(eq(users.id, existing.id));
    // Users that this account supervised as an instructor stay assigned to it.
    return email;
  }

  await db.insert(users).values({
    email,
    passwordHash: await hashPassword(password),
    firstName: env.SEED_ADMIN_FIRST_NAME,
    lastName: env.SEED_ADMIN_LAST_NAME,
    role: 'SUPERADMIN',
    status: 'ACTIVE',
  });
  return email;
}
