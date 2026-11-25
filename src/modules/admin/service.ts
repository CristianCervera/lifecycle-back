import { and, count, desc, eq, gte, max, sql } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { db } from '../../db/client.js';
import { observations, users, type Locale, type Role, type User } from '../../db/schema.js';
import { buildCycles } from '../../domain/billings.js';
import { addDays, todayIso } from '../../domain/dates.js';
import { invitationEmail } from '../../emails/templates.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { getMailer } from '../../lib/mailer.js';
import { findUserByEmail, findUserById } from '../auth/service.js';
import { listObservations } from '../observations/service.js';
import { issueToken, revokeTokens } from '../tokens.js';
import { toPublicUser } from '../users.js';

/** Returns a user supervised by the admin or throws 404. */
export async function getManagedUser(adminId: string, userId: string): Promise<User> {
  const [user] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, userId), eq(users.adminId, adminId)));
  if (!user) throw notFound('USER_NOT_FOUND');
  return user;
}

export interface InvitationResult {
  invitationExpiresAt: Date;
  emailSent: boolean;
  /** Only returned when the email could not be sent, so the admin can share it another way. */
  invitationUrl?: string;
}

async function sendInvitation(user: User, admin: User): Promise<InvitationResult> {
  await revokeTokens(user.id, 'INVITATION');
  const { token, expiresAt } = await issueToken(user.id, 'INVITATION', env.INVITATION_TTL_HOURS * 3_600_000);
  const url = `${env.APP_URL}/invite/${token}`;
  const mail = invitationEmail({
    locale: user.locale,
    name: user.firstName,
    adminName: `${admin.firstName} ${admin.lastName}`.trim(),
    url,
    ttlHours: env.INVITATION_TTL_HOURS,
  });
  try {
    await getMailer().send({ to: user.email, ...mail });
    return { invitationExpiresAt: expiresAt, emailSent: true };
  } catch (err) {
    // The account and the invitation already exist: never lose them because of the email provider.
    console.error(`✉️  Invitation email to ${user.email} failed:`, err);
    return { invitationExpiresAt: expiresAt, emailSent: false, invitationUrl: url };
  }
}

export async function inviteUser(
  adminId: string,
  data: { email: string; firstName: string; lastName?: string; locale: Locale; role: Role },
) {
  const admin = await findUserById(adminId);
  if (!admin) throw notFound();
  if (await findUserByEmail(data.email)) throw conflict('EMAIL_IN_USE');
  const [user] = await db
    .insert(users)
    .values({
      email: data.email,
      firstName: data.firstName,
      lastName: data.lastName ?? '',
      locale: data.locale,
      role: data.role,
      status: 'PENDING',
      adminId,
    })
    .returning();
  return { user: toPublicUser(user!), ...(await sendInvitation(user!, admin)) };
}

export async function resendInvitation(adminId: string, userId: string) {
  const user = await getManagedUser(adminId, userId);
  if (user.status !== 'PENDING') throw badRequest('USER_ALREADY_ACTIVE');
  const admin = await findUserById(adminId);
  return sendInvitation(user, admin!);
}

export async function listUsers(adminId: string, today = todayIso()) {
  const lastObs = db
    .select({ userId: observations.userId, lastObservation: max(observations.date).as('last_observation') })
    .from(observations)
    .groupBy(observations.userId)
    .as('last_obs');

  const rows = await db
    .select({ user: users, lastObservation: lastObs.lastObservation })
    .from(users)
    .leftJoin(lastObs, eq(lastObs.userId, users.id))
    .where(eq(users.adminId, adminId))
    .orderBy(desc(users.createdAt));

  return Promise.all(
    rows.map(async ({ user, lastObservation }) => {
      let currentCycle: { startDate: string; day: number; peakDate: string | null; todayStamp: string | null } | null = null;
      if (lastObservation) {
        // Only the last ~3 months are needed to know the current cycle.
        const recent = await listObservations(user.id, { from: addDays(today, -120) });
        const cycle = buildCycles(recent, today).at(-1);
        if (cycle) {
          const todayDay = cycle.days.find((d) => d.date === today);
          currentCycle = {
            startDate: cycle.startDate,
            day: cycle.length,
            peakDate: cycle.peakDate,
            todayStamp: todayDay?.stamp ?? null,
          };
        }
      }
      return { ...toPublicUser(user), lastObservation: lastObservation ?? null, currentCycle };
    }),
  );
}

export async function updateUser(adminId: string, userId: string, data: { status?: 'ACTIVE' | 'DISABLED'; firstName?: string; lastName?: string; locale?: Locale }) {
  const user = await getManagedUser(adminId, userId);
  if (data.status && user.status === 'PENDING') throw badRequest('USER_PENDING');
  const [updated] = await db.update(users).set(data).where(eq(users.id, userId)).returning();
  if (data.status === 'DISABLED') await revokeTokens(userId, 'REFRESH');
  return toPublicUser(updated!);
}

export async function deleteUser(adminId: string, userId: string) {
  await getManagedUser(adminId, userId);
  await db.delete(users).where(eq(users.id, userId));
}

export async function getStats(adminId: string, today = todayIso()) {
  const [byStatus, [active]] = await Promise.all([
    db.select({ status: users.status, total: count() }).from(users).where(eq(users.adminId, adminId)).groupBy(users.status),
    db
      .select({ total: sql<number>`count(distinct ${observations.userId})`.mapWith(Number) })
      .from(observations)
      .innerJoin(users, eq(users.id, observations.userId))
      .where(and(eq(users.adminId, adminId), gte(observations.date, addDays(today, -6)))),
  ]);
  const totals = { PENDING: 0, ACTIVE: 0, DISABLED: 0 };
  for (const row of byStatus) totals[row.status] = row.total;
  return {
    totalUsers: totals.PENDING + totals.ACTIVE + totals.DISABLED,
    activeUsers: totals.ACTIVE,
    pendingUsers: totals.PENDING,
    disabledUsers: totals.DISABLED,
    chartingThisWeek: active?.total ?? 0,
  };
}
