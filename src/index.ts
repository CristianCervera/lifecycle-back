import { env } from './config/env.js';
import { closeDb, getDb } from './db/client.js';
import { ensureSuperadmin } from './db/bootstrap.js';
import { createApp } from './app.js';
import { runDueReminders } from './modules/reminders/service.js';
import { runAppointmentReminders } from './modules/appointments/service.js';

await getDb().migrate();
const superadmin = await ensureSuperadmin();
if (superadmin) console.log(`👑 Superadmin ready from SEED_ADMIN_EMAIL: ${superadmin}`);

// Daily reminders: checked every minute while the server is awake. On hosts that sleep
// (Render free) an external cron should also call POST /api/internal/reminders/run.
const reminderTimer = setInterval(() => {
  runDueReminders().catch((err) => console.error('🔔 Reminder run failed:', err));
  runAppointmentReminders().catch((err) => console.error('📅 Appointment reminders failed:', err));
}, 60_000);

const server = createApp().listen(env.PORT, () => {
  console.log(`🌿 Lifecycle API listening on port ${env.PORT} (${env.NODE_ENV})`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    clearInterval(reminderTimer);
    server.close(async () => {
      await closeDb();
      process.exit(0);
    });
  });
}
