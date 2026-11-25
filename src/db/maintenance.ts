import { and, eq, ne, sql } from 'drizzle-orm';
import { env } from '../config/env.js';
import { db } from './client.js';
import { maintenanceRuns, users } from './schema.js';

/**
 * One-off purge requested with PURGE_USERS_EXCEPT=<email>: deletes every other account
 * (their observations, tokens and comments cascade). Safeguards:
 *  - aborts unless the kept email belongs to an ACTIVE ADMIN (you can never lock yourself out);
 *  - runs only once per value (recorded in maintenance_runs), so restarts do not delete new users.
 */
export async function purgeUsersIfRequested(): Promise<{ deleted: number } | null> {
  const keep = env.PURGE_USERS_EXCEPT?.trim().toLowerCase();
  if (!keep) return null;

  const runKey = `purge-users-except:${keep}`;
  const [alreadyRun] = await db.select().from(maintenanceRuns).where(eq(maintenanceRuns.key, runKey));
  if (alreadyRun) {
    console.log(`ℹ️  PURGE_USERS_EXCEPT already executed on ${alreadyRun.createdAt.toISOString()}; you can remove the variable.`);
    return null;
  }

  const [kept] = await db.select().from(users).where(sql`lower(${users.email}) = ${keep}`);
  if (!kept || kept.role !== 'ADMIN' || kept.status !== 'ACTIVE') {
    console.error(`❌ PURGE_USERS_EXCEPT aborted: ${keep} is not an active administrator. Nothing was deleted.`);
    return null;
  }

  return db.transaction(async (tx) => {
    const deleted = await tx.delete(users).where(ne(users.id, kept.id)).returning({ email: users.email });
    await tx.update(users).set({ adminId: null }).where(and(eq(users.id, kept.id)));
    await tx.insert(maintenanceRuns).values({ key: runKey, details: `deleted ${deleted.length} users` });
    console.log(`🧹 PURGE_USERS_EXCEPT: deleted ${deleted.length} users, kept ${keep}. Remove the variable now.`);
    return { deleted: deleted.length };
  });
}
