import { env } from './config/env.js';
import { closeDb, getDb } from './db/client.js';
import { ensureSuperadmin } from './db/bootstrap.js';
import { createApp } from './app.js';

await getDb().migrate();
const superadmin = await ensureSuperadmin();
if (superadmin) console.log(`👑 Superadmin ready from SEED_ADMIN_EMAIL: ${superadmin}`);

const server = createApp().listen(env.PORT, () => {
  console.log(`🌿 Lifecycle API listening on port ${env.PORT} (${env.NODE_ENV})`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(async () => {
      await closeDb();
      process.exit(0);
    });
  });
}
