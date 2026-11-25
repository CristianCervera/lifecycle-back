import { and, eq, isNull, ne, or } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { observations, pushSubscriptions, reminders, users, type Locale } from '../../db/schema.js';
import { isReminderDue, localNow } from '../../domain/reminders.js';
import { getPushSender, type PushPayload } from '../../lib/push.js';
import { chartUserId } from '../couples/service.js';

const DEFAULTS = { enabled: false, time: '21:00', timeZone: 'Europe/Madrid' };

const texts: Record<Locale, { reminder: Omit<PushPayload, 'url'>; test: Omit<PushPayload, 'url'> }> = {
  es: {
    reminder: { title: 'Lifecycle', body: '¿Cómo ha sido hoy? Registra tu observación del día 🌿', tag: 'daily-reminder' },
    test: { title: 'Lifecycle', body: '¡Las notificaciones funcionan! Te recordaremos registrar cada día.', tag: 'test' },
  },
  en: {
    reminder: { title: 'Lifecycle', body: 'How was today? Record your observation of the day 🌿', tag: 'daily-reminder' },
    test: { title: 'Lifecycle', body: 'Notifications work! We will remind you to chart every day.', tag: 'test' },
  },
};

export async function getSettings(userId: string) {
  const [row] = await db.select().from(reminders).where(eq(reminders.userId, userId));
  const devices = await db.$count(pushSubscriptions, eq(pushSubscriptions.userId, userId));
  return { ...DEFAULTS, ...(row ? { enabled: row.enabled, time: row.time, timeZone: row.timeZone } : {}), devices };
}

export async function updateSettings(userId: string, data: { enabled: boolean; time: string; timeZone: string }) {
  await db
    .insert(reminders)
    .values({ userId, ...data })
    .onConflictDoUpdate({ target: reminders.userId, set: data });
  return getSettings(userId);
}

export async function saveSubscription(userId: string, sub: { endpoint: string; p256dh: string; auth: string; userAgent?: string }) {
  // The endpoint identifies the browser: if another account used it before, it now belongs to this one.
  await db
    .insert(pushSubscriptions)
    .values({ userId, ...sub })
    .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId, p256dh: sub.p256dh, auth: sub.auth, userAgent: sub.userAgent } });
}

export async function deleteSubscription(userId: string, endpoint: string) {
  await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
}

/** Sends a notification to every device of the user. Returns how many were delivered. */
export async function sendToUser(userId: string, payload: PushPayload): Promise<number> {
  const subs = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
  let delivered = 0;
  for (const sub of subs) {
    const result = await getPushSender().send(sub, payload);
    if (result === 'ok') delivered++;
    if (result === 'gone') await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id));
  }
  return delivered;
}

export async function sendTest(userId: string, locale: Locale) {
  return sendToUser(userId, { ...texts[locale].test, url: '/settings' });
}

/**
 * Sends today's reminder to every active user whose local time has reached their reminder
 * and who has not recorded today's observation yet. Safe to call as often as wanted.
 */
export async function runDueReminders(now = new Date()) {
  const candidates = await db
    .select({ reminder: reminders, locale: users.locale })
    .from(reminders)
    .innerJoin(users, eq(users.id, reminders.userId))
    .where(and(eq(reminders.enabled, true), eq(users.status, 'ACTIVE'), eq(users.role, 'USER')));

  let sent = 0;
  for (const { reminder, locale } of candidates) {
    const local = localNow(reminder.timeZone, now);
    if (!isReminderDue(reminder, local)) continue;

    // Claim the day atomically so concurrent runs never send twice.
    const claimed = await db
      .update(reminders)
      .set({ lastSentOn: local.date })
      .where(and(eq(reminders.userId, reminder.userId), or(isNull(reminders.lastSentOn), ne(reminders.lastSentOn, local.date))))
      .returning({ userId: reminders.userId });
    if (claimed.length === 0) continue;

    const [already] = await db
      .select({ id: observations.id })
      .from(observations)
      .where(and(eq(observations.userId, await chartUserId(reminder.userId)), eq(observations.date, local.date)));
    if (already) continue; // already charted today (by them or their partner): no need to remind

    if ((await sendToUser(reminder.userId, { ...texts[locale].reminder, url: `/log/${local.date}` })) > 0) sent++;
  }
  return { checked: candidates.length, sent };
}
