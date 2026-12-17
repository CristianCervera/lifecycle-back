import { avatarPath } from '../users.js';
import { and, asc, eq, gt, gte, inArray, isNull, lt, ne, or, type SQL } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { db } from '../../db/client.js';
import { appointments, users, type Appointment, type Locale, type User } from '../../db/schema.js';
import { dueReminders, reminderToSend, type AppointmentReminder } from '../../domain/appointments.js';
import { buildCalendar, type IcsEvent } from '../../domain/ics.js';
import { localNow } from '../../domain/reminders.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { createOpaqueToken } from '../../lib/security.js';
import { findUserById } from '../auth/service.js';
import { chartMembers, chartUserId } from '../couples/service.js';
import { sendToUser } from '../reminders/service.js';

const MINUTE = 60_000;
const endOf = (a: Pick<Appointment, 'startsAt' | 'durationMinutes'>) => new Date(a.startsAt.getTime() + a.durationMinutes * MINUTE);
const fullName = (u: Pick<User, 'firstName' | 'lastName'>) => `${u.firstName} ${u.lastName}`.trim();
const person = (u: User) => ({ id: u.id, firstName: u.firstName, lastName: u.lastName, avatarPath: avatarPath(u) });

/** «Lucía Martín y Marcos Ruiz» for linked accounts. */
async function membersOf(ownerId: string) {
  const ids = await chartMembers(ownerId);
  return (await db.select().from(users).where(inArray(users.id, ids))).sort((a, b) => (a.id === ownerId ? -1 : b.id === ownerId ? 1 : 0));
}
const joinNames = (list: User[], locale: Locale) => {
  const names = list.map((u) => u.firstName);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} ${locale === 'es' ? 'y' : 'and'} ${names.at(-1)}` : (names[0] ?? '');
};

async function present(a: Appointment, staff = false) {
  const [members, instructor] = await Promise.all([membersOf(a.userId), a.instructorId ? findUserById(a.instructorId) : undefined]);
  return {
    id: a.id,
    startsAt: a.startsAt,
    endsAt: endOf(a),
    durationMinutes: a.durationMinutes,
    timeZone: a.timeZone,
    location: a.location,
    meetingUrl: a.meetingUrl,
    notes: a.notes,
    status: a.status,
    ...(staff ? { staffNotes: a.staffNotes, staffNotesUpdatedAt: a.staffNotesUpdatedAt } : {}),
    user: { id: a.userId, members: members.map(person) },
    instructor: instructor ? person(instructor) : null,
  };
}
export type AppointmentView = Awaited<ReturnType<typeof present>>;

// ---------- Texts ----------

const formatWhen = (date: Date, timeZone: string, locale: Locale, style: 'full' | 'time') =>
  new Intl.DateTimeFormat(locale === 'es' ? 'es-ES' : 'en-GB', {
    timeZone,
    ...(style === 'full' ? { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit' }),
  }).format(date);

const copy = {
  es: {
    created: (who: string, when: string) => `${who} ha agendado una cita contigo: ${when}.`,
    moved: (who: string, when: string) => `${who} ha cambiado vuestra cita: ${when}.`,
    cancelled: (who: string, when: string) => `${who} ha cancelado la cita del ${when}.`,
    link: (who: string, when: string) => `${who} ha añadido el enlace de la videollamada a vuestra cita del ${when}.`,
    join: 'Videollamada',
    '24h': (who: string, time: string) => `Mañana tienes cita con ${who} a las ${time}.`,
    morning: (who: string, time: string) => `Hoy tienes cita con ${who} a las ${time}.`,
    '1h': (who: string, time: string) => `Tu cita con ${who} empieza en una hora (${time}).`,
    title: 'Cita',
    summary: (who: string) => `Cita Billings con ${who}`,
    calendar: 'Lifecycle · Citas',
  },
  en: {
    created: (who: string, when: string) => `${who} booked an appointment with you: ${when}.`,
    moved: (who: string, when: string) => `${who} changed your appointment: ${when}.`,
    cancelled: (who: string, when: string) => `${who} cancelled the appointment on ${when}.`,
    link: (who: string, when: string) => `${who} added the video call link to your appointment on ${when}.`,
    join: 'Video call',
    '24h': (who: string, time: string) => `Tomorrow you have an appointment with ${who} at ${time}.`,
    morning: (who: string, time: string) => `Today you have an appointment with ${who} at ${time}.`,
    '1h': (who: string, time: string) => `Your appointment with ${who} starts in one hour (${time}).`,
    title: 'Appointment',
    summary: (who: string) => `Billings appointment with ${who}`,
    calendar: 'Lifecycle · Appointments',
  },
} as const;

/** Notifies the user (and their linked account) about a change made by the instructor. */
async function notifyUsers(a: Appointment, kind: 'created' | 'moved' | 'cancelled' | 'link') {
  const instructor = a.instructorId ? await findUserById(a.instructorId) : undefined;
  for (const member of await membersOf(a.userId)) {
    const t = copy[member.locale];
    const body = t[kind](instructor ? fullName(instructor) : 'Lifecycle', formatWhen(a.startsAt, a.timeZone, member.locale, 'full'));
    await sendToUser(member.id, { title: t.title, body, tag: `appointment-${a.id}`, url: '/today' });
  }
}

// ---------- Queries ----------

const upcoming = (now: Date): SQL => and(eq(appointments.status, 'SCHEDULED'), gt(appointments.startsAt, new Date(now.getTime() - 4 * 60 * MINUTE)))!;

/** Upcoming appointments of a user (shared with their linked account). */
export async function listForUser(userId: string, now = new Date()) {
  const owner = await chartUserId(userId);
  const rows = await db.select().from(appointments).where(and(eq(appointments.userId, owner), upcoming(now))).orderBy(asc(appointments.startsAt)).limit(20);
  return Promise.all(rows.filter((a) => endOf(a) > now).map((a) => present(a)));
}

/** Appointments in a time range for the instructor's agenda (a superadmin sees all). */
export async function listForStaff(staff: User, range: { from: Date; to: Date }) {
  const rows = await db
    .select()
    .from(appointments)
    .where(
      and(
        eq(appointments.status, 'SCHEDULED'),
        gte(appointments.startsAt, range.from),
        lt(appointments.startsAt, range.to),
        staff.role === 'SUPERADMIN' ? undefined : eq(appointments.instructorId, staff.id),
      ),
    )
    .orderBy(asc(appointments.startsAt));
  return Promise.all(rows.map((a) => present(a, true)));
}

/** Scheduled appointments of one supervised user (upcoming and of the last two years, for the chart). */
export async function listOfUser(userId: string, now = new Date()) {
  const owner = await chartUserId(userId);
  const rows = await db
    .select()
    .from(appointments)
    .where(and(eq(appointments.userId, owner), eq(appointments.status, 'SCHEDULED'), gt(appointments.startsAt, new Date(now.getTime() - 730 * 24 * 60 * MINUTE))))
    .orderBy(asc(appointments.startsAt));
  return Promise.all(rows.map((a) => present(a, true)));
}

export async function findAppointment(id: string) {
  const [row] = await db.select().from(appointments).where(eq(appointments.id, id));
  if (!row) throw notFound();
  return row;
}

// ---------- Changes ----------

export interface AppointmentInput {
  startsAt: Date;
  durationMinutes: number;
  timeZone: string;
  location?: string | null;
  meetingUrl?: string | null;
  notes?: string | null;
}

async function assertFree(instructorId: string, startsAt: Date, durationMinutes: number, ignoreId?: string) {
  const end = new Date(startsAt.getTime() + durationMinutes * MINUTE);
  const others = await db
    .select()
    .from(appointments)
    .where(
      and(
        eq(appointments.instructorId, instructorId),
        eq(appointments.status, 'SCHEDULED'),
        lt(appointments.startsAt, end),
        gt(appointments.startsAt, new Date(startsAt.getTime() - 24 * 60 * MINUTE)),
        ignoreId ? ne(appointments.id, ignoreId) : undefined,
      ),
    );
  if (others.some((o) => endOf(o) > startsAt)) throw conflict('APPOINTMENT_OVERLAP');
}

/** Reminders whose moment already passed when (re)scheduling are not sent late. */
function initialReminders(startsAt: Date, timeZone: string, now: Date) {
  const pending = { status: 'SCHEDULED' as const, startsAt, timeZone, reminded24hAt: null, remindedMorningAt: null, reminded1hAt: null };
  const due = dueReminders(pending, now);
  const today = localNow(timeZone, now);
  const day = localNow(timeZone, startsAt);
  return {
    reminded24hAt: due.includes('24h') ? now : null,
    // Same day and already past 8:00, or an appointment before 8:00: no morning reminder
    remindedMorningAt: due.includes('morning') || (today.date === day.date && today.time >= '08:00') ? now : null,
    reminded1hAt: due.includes('1h') ? now : null,
  };
}

function validateTime(startsAt: Date, now: Date) {
  if (startsAt.getTime() < now.getTime() - 5 * MINUTE) throw badRequest('APPOINTMENT_IN_PAST');
  if (startsAt.getTime() > now.getTime() + 2 * 365 * 24 * 60 * MINUTE) throw badRequest('APPOINTMENT_TOO_FAR');
}

export async function createAppointment(actor: User, user: User, data: AppointmentInput, now = new Date()) {
  validateTime(data.startsAt, now);
  const instructorId = actor.role === 'ADMIN' ? actor.id : (user.adminId ?? actor.id);
  await assertFree(instructorId, data.startsAt, data.durationMinutes);
  const [row] = await db
    .insert(appointments)
    .values({
      userId: await chartUserId(user.id),
      instructorId,
      startsAt: data.startsAt,
      durationMinutes: data.durationMinutes,
      timeZone: data.timeZone,
      location: data.location?.trim() || null,
      meetingUrl: data.meetingUrl?.trim() || null,
      notes: data.notes?.trim() || null,
      ...initialReminders(data.startsAt, data.timeZone, now),
    })
    .returning();
  await notifyUsers(row!, 'created');
  return present(row!, true);
}

export async function updateAppointment(a: Appointment, data: Partial<AppointmentInput>, now = new Date()) {
  if (a.status !== 'SCHEDULED') throw badRequest('APPOINTMENT_CANCELLED');
  if (endOf(a) <= now) throw badRequest('APPOINTMENT_ENDED');
  const startsAt = data.startsAt ?? a.startsAt;
  const durationMinutes = data.durationMinutes ?? a.durationMinutes;
  const timeZone = data.timeZone ?? a.timeZone;
  const moved = startsAt.getTime() !== a.startsAt.getTime();
  if (moved) validateTime(startsAt, now);
  if (a.instructorId && (moved || durationMinutes !== a.durationMinutes)) await assertFree(a.instructorId, startsAt, durationMinutes, a.id);
  const [row] = await db
    .update(appointments)
    .set({
      startsAt,
      durationMinutes,
      timeZone,
      ...(data.location !== undefined ? { location: data.location?.trim() || null } : {}),
      ...(data.notes !== undefined ? { notes: data.notes?.trim() || null } : {}),
      ...(data.meetingUrl !== undefined ? { meetingUrl: data.meetingUrl?.trim() || null } : {}),
      ...(moved ? initialReminders(startsAt, timeZone, now) : {}),
      updatedAt: now,
    })
    .where(eq(appointments.id, a.id))
    .returning();
  if (moved) await notifyUsers(row!, 'moved');
  else if (row!.meetingUrl && row!.meetingUrl !== a.meetingUrl) await notifyUsers(row!, 'link');
  return present(row!, true);
}

/** One appointment for the instructor's session page (with private notes). */
export const presentForStaff = (a: Appointment) => present(a, true);

/** The instructor writes the session notes: during the call or afterwards, at any time. */
export async function saveStaffNotes(a: Appointment, body: string) {
  const text = body.trim();
  const [row] = await db
    .update(appointments)
    .set({ staffNotes: text || null, staffNotesUpdatedAt: new Date() })
    .where(eq(appointments.id, a.id))
    .returning();
  return present(row!, true);
}

export async function cancelAppointment(a: Appointment) {
  if (a.status === 'CANCELLED') return;
  const [row] = await db.update(appointments).set({ status: 'CANCELLED', updatedAt: new Date() }).where(eq(appointments.id, a.id)).returning();
  if (row!.startsAt > new Date()) await notifyUsers(row!, 'cancelled');
}

// ---------- Reminders: 24 h before, 8:00 on the day and 1 h before ----------

export async function runAppointmentReminders(now = new Date()) {
  const candidates = await db
    .select()
    .from(appointments)
    .where(
      and(
        eq(appointments.status, 'SCHEDULED'),
        gt(appointments.startsAt, now),
        lt(appointments.startsAt, new Date(now.getTime() + 25 * 60 * MINUTE)),
        or(isNull(appointments.reminded24hAt), isNull(appointments.remindedMorningAt), isNull(appointments.reminded1hAt)),
      ),
    );
  let sent = 0;
  for (const a of candidates) {
    const due = dueReminders(a, now);
    const kind = reminderToSend(due);
    if (!kind) continue;
    // Claim atomically (concurrent runs never send twice); older due reminders are skipped
    const set = {
      ...(due.includes('24h') ? { reminded24hAt: now } : {}),
      ...(due.includes('morning') ? { remindedMorningAt: now } : {}),
      ...(due.includes('1h') ? { reminded1hAt: now } : {}),
    };
    const column = { '24h': appointments.reminded24hAt, morning: appointments.remindedMorningAt, '1h': appointments.reminded1hAt }[kind];
    const claimed = await db.update(appointments).set(set).where(and(eq(appointments.id, a.id), isNull(column))).returning({ id: appointments.id });
    if (claimed.length === 0) continue;
    sent += await sendReminder(a, kind);
  }
  return { checked: candidates.length, sent };
}

async function sendReminder(a: Appointment, kind: AppointmentReminder) {
  const members = await membersOf(a.userId);
  const instructor = a.instructorId ? await findUserById(a.instructorId) : undefined;
  let delivered = 0;
  for (const m of members) {
    const t = copy[m.locale];
    const who = instructor ? fullName(instructor) : 'Lifecycle';
    delivered += await sendToUser(m.id, { title: t.title, body: t[kind](who, formatWhen(a.startsAt, a.timeZone, m.locale, 'time')), tag: `appointment-${a.id}`, url: '/today' });
  }
  if (instructor) {
    const t = copy[instructor.locale];
    delivered += await sendToUser(instructor.id, {
      title: t.title,
      body: t[kind](joinNames(members, instructor.locale), formatWhen(a.startsAt, a.timeZone, instructor.locale, 'time')),
      tag: `appointment-${a.id}`,
      url: `/admin/users/${a.userId}`,
    });
  }
  return delivered;
}

// ---------- Calendar (.ics) ----------

async function toEvent(a: Appointment, viewer: User): Promise<IcsEvent> {
  const t = copy[viewer.locale];
  const members = await membersOf(a.userId);
  const instructor = a.instructorId ? await findUserById(a.instructorId) : undefined;
  const staffView = viewer.role !== 'USER';
  const who = staffView ? members.map(fullName).join(viewer.locale === 'es' ? ' y ' : ' and ') : instructor ? fullName(instructor) : 'Lifecycle';
  return {
    uid: `${a.id}@lifecycle`,
    start: a.startsAt,
    end: endOf(a),
    summary: t.summary(who),
    description: [a.meetingUrl && `${t.join}: ${a.meetingUrl}`, a.notes, staffView ? `${env.APP_URL}/admin/users/${a.userId}` : env.APP_URL].filter(Boolean).join('\n\n'),
    location: a.location ?? a.meetingUrl,
    url: a.meetingUrl,
    cancelled: a.status === 'CANCELLED',
    sequence: Math.floor((a.updatedAt.getTime() - a.createdAt.getTime()) / 1000),
    updated: a.updatedAt,
  };
}

/** Appointments visible to someone: their own as instructor, or their chart's as user. */
async function appointmentsFor(viewer: User, now: Date) {
  const since = new Date(now.getTime() - 90 * 24 * 60 * MINUTE);
  const who = viewer.role === 'USER' ? eq(appointments.userId, await chartUserId(viewer.id)) : eq(appointments.instructorId, viewer.id);
  return db.select().from(appointments).where(and(who, gt(appointments.startsAt, since))).orderBy(asc(appointments.startsAt));
}

export async function calendarFeed(token: string, now = new Date()) {
  const [viewer] = await db.select().from(users).where(eq(users.calendarToken, token));
  if (!viewer || viewer.status !== 'ACTIVE') throw notFound();
  const rows = await appointmentsFor(viewer, now);
  return buildCalendar(copy[viewer.locale].calendar, await Promise.all(rows.map((a) => toEvent(a, viewer))), now);
}

export async function singleEvent(a: Appointment, viewer: User) {
  return buildCalendar(copy[viewer.locale].calendar, [await toEvent(a, viewer)]);
}

/** Private subscription URL of the viewer's calendar (created on first use). */
export async function feedUrl(userId: string, reset = false) {
  const user = await findUserById(userId);
  if (!user) throw notFound();
  let token = user.calendarToken;
  if (!token || reset) {
    token = createOpaqueToken().token;
    await db.update(users).set({ calendarToken: token }).where(eq(users.id, user.id));
  }
  return { url: `${env.APP_URL}/api/calendar/${token}.ics` };
}

/** Whether the viewer can see this appointment (as member of the chart). */
export async function isMember(a: Appointment, userId: string) {
  return (await chartMembers(a.userId)).includes(userId);
}
