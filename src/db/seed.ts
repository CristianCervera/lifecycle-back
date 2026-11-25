import { env } from '../config/env.js';
import { closeDb, getDb } from './client.js';
import { ensureInitialAdmin } from './bootstrap.js';

await getDb().migrate();
const created = await ensureInitialAdmin();
if (created) console.log(`✅ Admin created: ${created}`);
else if (!env.SEED_ADMIN_EMAIL || !env.SEED_ADMIN_PASSWORD) console.log('ℹ️  Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD to create the first admin');
else console.log('ℹ️  An admin already exists, nothing to do');
await closeDb();
