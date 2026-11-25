import { env } from './config/env.js';
import { closeDb, getDb } from './db/client.js';
import { createApp } from './app.js';

await getDb().migrate();
const server = createApp().listen(env.PORT, () => {
  console.log(`🌿 Lifecycle API listening on http://localhost:${env.PORT}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(async () => {
      await closeDb();
      process.exit(0);
    });
  });
}
