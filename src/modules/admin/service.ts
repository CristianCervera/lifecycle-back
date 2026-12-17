import { and, asc, count, desc, eq, gte, inArray, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { env } from '../../config/env.js';
import { db } from '../../db/client.js';
import { messages, observations, users, type Locale, type Role, type User } from '../../db/schema.js';
import { buildCycles, type ObservationInput } from '../../domain/billings.js';
import { addDays, todayIso } from '../../domain/dates.js';
import { accountCreatedEmail } from '../../emails/templates.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { getMailer } from '../../lib/mailer.js';
import { findUserByEmail, findUserById } from '../auth/service.js';
import { toObservationInput } from '../observations/service.js';
import { getBips } from '../observations/charting.js';
import { acceptedCouple, chartUserIds } from '../couples/service.js';
import { sendToUser } from '../reminders/service.js';
import { unreadFromUsers } from '../chat/service.js';
import { pendingConsents } from '../consent/service.js';
import { revokeTokens } from '../tokens.js';
import { hashPassword } from '../../lib/security.js';
import { avatarPath, toPublicUser } from '../users.js';

/*
 * Permissions
 *  - SUPERADMIN: full CRUD over every ADMIN and USER (not over other superadmins nor itself).
 *  - ADMIN (Billings instructor): full CRUD over the USERs assigned to them.
 */

export async function getActor(actorId: string): Promise<User> {
  const actor = await findUserById(actorId);
  if (!actor || actor.status !== 'ACTIVE' || (actor.role !== 'ADMIN' && actor.role !== 'SUPERADMIN')) throw forbidden();
  return actor;
}

/** SQL condition with the accounts the actor is allowed to manage. */
function scope(actor: User): SQL {
  return actor.role === 'SUPERADMIN'
    ? and(ne(users.role, 'SUPERADMIN'), ne(users.id, actor.id))!
    : and(eq(users.role, 'USER'), eq(users.adminId, actor.id))!;
}

/** Returns a user the actor can manage, or 404 (never reveals other accounts). */
export async function getManagedUser(actorId: string, userId: string): Promise<User> {
  const actor = await getActor(actorId);
  const [user] = await db.select().from(users).where(and(eq(users.id, userId), scope(actor)));
  if (!user) throw notFound('USER_NOT_FOUND');
  return user;
}

/** Validates the instructor a USER is assigned to (superadmin only). */
async function resolveInstructor(adminId: string | null | undefined): Promise<string | null> {
  if (!adminId) return null;
  const instructor = await findUserById(adminId);
  if (!instructor || (instructor.role !== 'ADMIN' && instructor.role !== 'SUPERADMIN')) throw badRequest('INVALID_INSTRUCTOR');
  return instructor.id;
}

/** Welcome email (best effort): never includes the password, only where to sign in. */
async function sendWelcome(user: User, creator: User) {
  const mail = accountCreatedEmail({
    locale: user.locale,
    name: user.firstName,
    creatorName: `${creator.firstName} ${creator.lastName}`.trim(),
    email: user.email,
    url: `${env.APP_URL}/login`,
    instructor: user.role === 'ADMIN',
  });
  try {
    await getMailer().send({ to: user.email, ...mail });
    return true;
  } catch (err) {
    console.error(`✉️  Welcome email to ${user.email} failed:`, err);
    return false;
  }
}

export interface CreateUserInput {
  email: string;
  firstName: string;
  lastName?: string;
  locale: Locale;
  role?: Exclude<Role, 'SUPERADMIN'>;
  adminId?: string | null;
  /** Initial password, given to the person by whoever creates the account. */
  password: string;
}

export async function createUser(actorId: string, data: CreateUserInput) {
  const actor = await getActor(actorId);
  const role = data.role ?? 'USER';
  let adminId: string | null;
  if (actor.role === 'ADMIN') {
    if (role !== 'USER' || (data.adminId && data.adminId !== actor.id)) throw forbidden('ROLE_NOT_ALLOWED');
    adminId = actor.id;
  } else {
    adminId = role === 'USER' ? await resolveInstructor(data.adminId) : null;
  }
  const existing = await findUserByEmail(data.email);
  // A registered account without instructor is added with «Add to my tutoring» instead
  if (existing?.role === 'USER' && existing.status === 'ACTIVE' && !existing.adminId) throw conflict('USER_EXISTS_UNASSIGNED');
  if (existing) throw conflict('EMAIL_IN_USE');

  const [user] = await db
    .insert(users)
    .values({
      email: data.email,
      passwordHash: await hashPassword(data.password),
      firstName: data.firstName,
      lastName: data.lastName ?? '',
      locale: data.locale,
      role,
      status: 'ACTIVE',
      adminId,
    })
    .returning();
  return { user: toPublicUser(user!), emailSent: await sendWelcome(user!, actor) };
}

export interface UpdateUserInput {
  firstName?: string;
  lastName?: string;
  email?: string;
  locale?: Locale;
  status?: 'ACTIVE' | 'DISABLED';
  role?: Exclude<Role, 'SUPERADMIN'>;
  adminId?: string | null;
  /** New password set by staff (e.g. the person forgot it). */
  password?: string;
}

export async function updateUser(actorId: string, userId: string, data: UpdateUserInput) {
  const actor = await getActor(actorId);
  const user = await getManagedUser(actorId, userId);
  if (actor.role !== 'SUPERADMIN' && (data.role !== undefined || data.adminId !== undefined)) throw forbidden('ROLE_NOT_ALLOWED');
  // Old accounts that never completed an invitation have no password: they are activated by giving them one
  if (data.status && user.status === 'PENDING' && !data.password) throw badRequest('USER_PENDING');

  const changes: Partial<User> = {};
  if (data.firstName !== undefined) changes.firstName = data.firstName;
  if (data.lastName !== undefined) changes.lastName = data.lastName;
  if (data.locale !== undefined) changes.locale = data.locale;
  if (data.status !== undefined) changes.status = data.status;
  if (data.password !== undefined) {
    changes.passwordHash = await hashPassword(data.password);
    if (user.status === 'PENDING' && data.status === undefined) changes.status = 'ACTIVE';
  }

  const emailChanged = data.email !== undefined && data.email !== user.email.toLowerCase();
  if (emailChanged) {
    const other = await findUserByEmail(data.email!);
    if (other && other.id !== user.id) throw conflict('EMAIL_IN_USE');
    changes.email = data.email;
  }

  const role = data.role ?? user.role;
  if (data.role !== undefined) changes.role = data.role;
  if (role === 'ADMIN') changes.adminId = null;
  else if (data.adminId !== undefined) changes.adminId = await resolveInstructor(data.adminId);

  const updated = await db.transaction(async (tx) => {
    // An instructor that stops being one leaves their users unassigned.
    if (user.role === 'ADMIN' && role === 'USER') await tx.update(users).set({ adminId: null }).where(eq(users.adminId, user.id));
    const [row] = await tx.update(users).set(changes).where(eq(users.id, userId)).returning();
    return row!;
  });

  // A disabled account or a new password closes every open session
  if (data.status === 'DISABLED' || data.password !== undefined) await revokeTokens(userId, 'REFRESH');
  return { user: toPublicUser(updated) };
}

export async function deleteUser(actorId: string, userId: string) {
  await getManagedUser(actorId, userId);
  // Observations, tokens and feedback cascade; users of a deleted instructor become unassigned.
  await db.delete(users).where(eq(users.id, userId));
}

export async function listUsers(actorId: string, filters: { role?: 'USER' | 'ADMIN'; adminId?: string } = {}, today = todayIso()) {
  const actor = await getActor(actorId);
  const instructor = alias(users, 'instructor');
  const lastObs = db
    .select({ userId: observations.userId, lastObservation: sql<string>`max(${observations.date})`.as('last_observation') })
    .from(observations)
    .groupBy(observations.userId)
    .as('last_obs');
  const assigned = db
    .select({ adminId: users.adminId, total: count().as('assigned_total') })
    .from(users)
    .groupBy(users.adminId)
    .as('assigned');

  const rows = await db
    .select({
      user: users,
      lastObservation: lastObs.lastObservation,
      instructor: { id: instructor.id, firstName: instructor.firstName, lastName: instructor.lastName },
      assignedUsers: assigned.total,
    })
    .from(users)
    .leftJoin(lastObs, eq(lastObs.userId, users.id))
    .leftJoin(instructor, eq(instructor.id, users.adminId))
    .leftJoin(assigned, eq(assigned.adminId, users.id))
    .where(
      and(
        scope(actor),
        filters.role ? eq(users.role, filters.role) : undefined,
        filters.adminId ? eq(users.adminId, filters.adminId) : undefined,
      ),
    )
    .orderBy(desc(users.createdAt));

  // Current cycle of every listed USER with ONE query (last ~4 months are enough).
  // Users in a couple show the shared chart (their partner's when the partner keeps it).
  const chartOf = await chartUserIds(rows.filter((r) => r.user.role === 'USER').map((r) => r.user.id));
  const charting = [...new Set([...chartOf.values()])];
  const recent = charting.length
    ? await db
        .select()
        .from(observations)
        .where(and(inArray(observations.userId, charting), gte(observations.date, addDays(today, -120))))
        .orderBy(asc(observations.date))
    : [];
  const bips = await getBips(charting);
  const pending = await pendingConsents(rows.map((r) => r.user));
  const unread = await unreadFromUsers([...new Set(rows.map((r) => chartOf.get(r.user.id) ?? r.user.id))]);
  const byUser = new Map<string, ObservationInput[]>();
  for (const o of recent) {
    const list = byUser.get(o.userId) ?? [];
    list.push(toObservationInput(o));
    byUser.set(o.userId, list);
  }

  return rows.map((row) => {
    const u = row.user;
    const owner = chartOf.get(u.id) ?? u.id;
    // Without the owner's consent the instructor does not see anything of the chart
    const hidden = pending.has(owner);
    const cycle = u.role === 'USER' && !hidden ? buildCycles(byUser.get(owner) ?? [], today, bips.get(owner)).at(-1) : undefined;
    return {
      ...toPublicUser(u),
      lastObservation: hidden ? null : owner !== u.id ? (byUser.get(owner)?.at(-1)?.date ?? null) : (row.lastObservation ?? null),
      /** The user has not signed the consent for their instructor yet. */
      consentPending: pending.has(u.id),
      currentCycle: cycle
        ? {
            startDate: cycle.startDate,
            day: cycle.length,
            peakDate: cycle.peakDate,
            todayStamp: cycle.days.find((d) => d.date === today)?.stamp ?? null,
          }
        : null,
      instructor: row.instructor?.id ? row.instructor : null,
      assignedUsers: u.role === 'ADMIN' ? Number(row.assignedUsers ?? 0) : null,
      /** Messages from this user the instructor has not read yet. */
      unreadMessages: unread.get(owner) ?? 0,
    };
  });
}

/** Accounts that can be assigned as instructor (superadmin only). */
export async function listInstructors(actorId: string) {
  const actor = await getActor(actorId);
  if (actor.role !== 'SUPERADMIN') throw forbidden();
  return db
    .select({ id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email, role: users.role, status: users.status })
    .from(users)
    .where(inArray(users.role, ['ADMIN', 'SUPERADMIN']))
    .orderBy(users.firstName);
}

export async function getStats(actorId: string, today = todayIso()) {
  const actor = await getActor(actorId);
  const [byStatus, byRole, [charting]] = await Promise.all([
    db.select({ status: users.status, total: count() }).from(users).where(scope(actor)).groupBy(users.status),
    db.select({ role: users.role, total: count() }).from(users).where(scope(actor)).groupBy(users.role),
    db
      .select({ total: sql<number>`count(distinct ${observations.userId})`.mapWith(Number) })
      .from(observations)
      .innerJoin(users, eq(users.id, observations.userId))
      .where(and(scope(actor), gte(observations.date, addDays(today, -6)))),
  ]);
  const status = { PENDING: 0, ACTIVE: 0, DISABLED: 0 };
  for (const row of byStatus) status[row.status] = row.total;
  const roles = { USER: 0, ADMIN: 0, SUPERADMIN: 0 };
  for (const row of byRole) roles[row.role] = row.total;
  return {
    totalUsers: status.PENDING + status.ACTIVE + status.DISABLED,
    activeUsers: status.ACTIVE,
    pendingUsers: status.PENDING,
    disabledUsers: status.DISABLED,
    totalAdmins: roles.ADMIN,
    totalRegularUsers: roles.USER,
    chartingThisWeek: charting?.total ?? 0,
  };
}

/**
 * An instructor adds a registered account that has no instructor to their tutoring.
 * Its linked account (if any) shares the chart, so it joins too.
 */
export async function claimUser(actorId: string, email: string) {
  const actor = await getActor(actorId);
  if (actor.role !== 'ADMIN') throw forbidden('ROLE_NOT_ALLOWED');
  const user = await findUserByEmail(email);
  if (user?.adminId === actor.id) throw conflict('ALREADY_YOURS');
  // Same answer whether the account does not exist or belongs to someone else
  if (!user || user.role !== 'USER' || user.status !== 'ACTIVE' || user.adminId) throw notFound('USER_NOT_AVAILABLE');
  const couple = await acceptedCouple(user.id);
  const ids = couple ? [couple.requesterId, couple.partnerId] : [user.id];
  await db.update(users).set({ adminId: actor.id }).where(and(inArray(users.id, ids), isNull(users.adminId)));
  const name = `${actor.firstName} ${actor.lastName}`.trim();
  for (const id of ids) {
    const member = await findUserById(id);
    if (!member) continue;
    await sendToUser(id, {
      title: 'Lifecycle',
      body: member.locale === 'es' ? `${name} te ha añadido a su tutoría. Firma el consentimiento para empezar.` : `${name} added you to their tutoring. Sign the consent to get started.`,
      tag: 'tutoring',
      url: '/consent',
    });
  }
  return (await findUserById(user.id))!;
}

/**
 * Inbox of a staff member: one entry per conversation (linked accounts share one), with its
 * people, last message and unread count. Instructors see every person they accompany (so they
 * can start a conversation); a superadmin only the conversations that already have messages.
 * Newest activity first, conversations without messages at the end (alphabetically).
 */
export async function listConversations(actorId: string) {
  const actor = await getActor(actorId);
  const rows = await db
    .select()
    .from(users)
    .where(and(scope(actor), eq(users.role, 'USER')))
    .orderBy(asc(users.firstName), asc(users.lastName));
  const chartOf = await chartUserIds(rows.map((u) => u.id));

  const groups = new Map<string, User[]>();
  for (const u of rows) {
    const owner = chartOf.get(u.id) ?? u.id;
    groups.set(owner, [...(groups.get(owner) ?? []), u]);
  }
  const ids = [...groups.keys()];
  const [unread, last] = await Promise.all([unreadFromUsers(ids), lastMessages(ids)]);

  const sender = (id: string | null) => (id ? rows.find((u) => u.id === id) : undefined);
  return ids
    .map((id) => {
      // The chart owner first, then their linked account
      const people = groups.get(id)!.sort((a, b) => Number(b.id === id) - Number(a.id === id));
      const m = last.get(id);
      return {
        /** Conversation key (the shared chart's owner). */
        id,
        /** Person to open: whose page and chat endpoints are used. */
        userId: people[0]!.id,
        people: people.map((u) => ({ id: u.id, firstName: u.firstName, lastName: u.lastName, avatarPath: avatarPath(u), status: u.status })),
        unread: unread.get(id) ?? 0,
        lastMessage: m
          ? {
              body: m.body.length > 140 ? `${m.body.slice(0, 137)}…` : m.body,
              createdAt: m.createdAt,
              mine: m.senderId === actor.id,
              /** Written by one of the users (null when written by staff). */
              fromUser: sender(m.senderId)?.firstName ?? null,
            }
          : null,
      };
    })
    .filter((c) => actor.role !== 'SUPERADMIN' || c.lastMessage)
    .sort((a, b) =>
      a.lastMessage && b.lastMessage
        ? b.lastMessage.createdAt.getTime() - a.lastMessage.createdAt.getTime()
        : a.lastMessage
          ? -1
          : b.lastMessage
            ? 1
            : 0,
    );
}

/** Latest message of each conversation. */
async function lastMessages(conversationIds: string[]) {
  if (conversationIds.length === 0) return new Map<string, typeof messages.$inferSelect>();
  const rows = await db
    .selectDistinctOn([messages.userId])
    .from(messages)
    .where(inArray(messages.userId, conversationIds))
    .orderBy(messages.userId, desc(messages.createdAt));
  return new Map(rows.map((m) => [m.userId, m]));
}
