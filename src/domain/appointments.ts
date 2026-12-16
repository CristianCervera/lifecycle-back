import { localNow } from './reminders.js';

export type AppointmentReminder = '24h' | 'morning' | '1h';

interface ReminderState {
  status: 'SCHEDULED' | 'CANCELLED';
  startsAt: Date;
  timeZone: string;
  reminded24hAt: Date | null;
  remindedMorningAt: Date | null;
  reminded1hAt: Date | null;
}

const HOUR = 3_600_000;
export const MORNING_TIME = '08:00';

/**
 * Reminders whose moment has arrived and were not sent yet:
 * 24 hours before, at 8:00 (local) on the day, and 1 hour before.
 */
export function dueReminders(a: ReminderState, now: Date): AppointmentReminder[] {
  const start = a.startsAt.getTime();
  if (a.status !== 'SCHEDULED' || now.getTime() >= start) return [];
  const due: AppointmentReminder[] = [];
  if (!a.reminded24hAt && now.getTime() >= start - 24 * HOUR) due.push('24h');
  const today = localNow(a.timeZone, now);
  const day = localNow(a.timeZone, a.startsAt);
  if (!a.remindedMorningAt && today.date === day.date && today.time >= MORNING_TIME && day.time > MORNING_TIME) due.push('morning');
  if (!a.reminded1hAt && now.getTime() >= start - HOUR) due.push('1h');
  return due;
}

/** Of several due reminders (e.g. the server was asleep), only the most recent one is worth sending. */
export function reminderToSend(due: AppointmentReminder[]): AppointmentReminder | null {
  for (const kind of ['1h', 'morning', '24h'] as const) if (due.includes(kind)) return kind;
  return null;
}
