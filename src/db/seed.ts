import { env } from '../config/env.js';
import { closeDb, getDb } from './client.js';
import { ensureSuperadmin } from './bootstrap.js';

await getDb().migrate();
const created = await ensureSuperadmin();
if (created) console.log(`✅ Superadmin ready: ${created}`);
else if (!env.SEED_ADMIN_EMAIL || !env.SEED_ADMIN_PASSWORD) console.log('ℹ️  Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD to create the superadmin');
else console.log('ℹ️  The superadmin already exists, nothing to do');
await closeDb();
