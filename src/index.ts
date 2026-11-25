import { env } from './config/env.js';
import { closeDb, getDb } from './db/client.js';
import { ensureInitialAdmin } from './db/bootstrap.js';
import { purgeUsersIfRequested } from './db/maintenance.js';
import { createApp } from './app.js';

await getDb().migrate();
const admin = await ensureInitialAdmin();
if (admin) console.log(`👤 Admin created from SEED_ADMIN_EMAIL: ${admin}`);
await purgeUsersIfRequested();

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
