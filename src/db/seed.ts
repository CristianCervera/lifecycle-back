import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { sql } from 'drizzle-orm';
import { closeDb, db, getDb } from './client.js';
import { users } from './schema.js';

/** Creates the first administrator so somebody can start inviting users. */
const email = process.env.SEED_ADMIN_EMAIL ?? 'admin@lifecycle.app';
const password = process.env.SEED_ADMIN_PASSWORD ?? 'ChangeMe123!';

await getDb().migrate();
const existing = await db.select().from(users).where(sql`lower(${users.email}) = ${email.toLowerCase()}`);
if (existing.length > 0) {
  console.log(`ℹ️  Admin ${email} already exists`);
} else {
  await db.insert(users).values({
    email: email.toLowerCase(),
    passwordHash: await bcrypt.hash(password, 12),
    firstName: process.env.SEED_ADMIN_FIRST_NAME ?? 'Admin',
    lastName: process.env.SEED_ADMIN_LAST_NAME ?? 'Lifecycle',
    role: 'ADMIN',
    status: 'ACTIVE',
  });
  console.log(`✅ Admin created: ${email}`);
}
await closeDb();
