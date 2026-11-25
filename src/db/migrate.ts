import { closeDb, getDb } from './client.js';

await getDb().migrate();
console.log('✅ Migrations applied');
await closeDb();
