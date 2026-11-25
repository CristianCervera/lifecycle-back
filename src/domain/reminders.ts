/** Time-zone helpers for daily reminders (no external dependency: uses Intl). */

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Local calendar date (YYYY-MM-DD) and time (HH:MM) of `now` in `timeZone`. */
export function localNow(timeZone: string, now = new Date()): { date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

/**
 * A reminder is due when it is enabled, the local time has reached the configured time
 * and none was sent yet on that local day. Late triggers (e.g. the server was asleep)
 * still send it the same day.
 */
export function isReminderDue(r: { enabled: boolean; time: string; lastSentOn: string | null }, local: { date: string; time: string }) {
  return r.enabled && local.time >= r.time && r.lastSentOn !== local.date;
}
