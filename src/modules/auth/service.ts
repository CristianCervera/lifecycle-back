import { asc, eq, sql } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { db } from '../../db/client.js';
import { consents, messages, observations, users, type Locale, type User } from '../../db/schema.js';
import { passwordResetEmail } from '../../emails/templates.js';
import { badRequest, conflict, forbidden, gone, notFound, unauthorized } from '../../lib/errors.js';
import { getMailer } from '../../lib/mailer.js';
import { hashPassword, signAccessToken, verifyPassword } from '../../lib/security.js';
import { findToken, isTokenUsable, issueToken, markTokenUsed, revokeTokens } from '../tokens.js';
import { toPublicUser } from '../users.js';

const DAY = 86_400_000;

export async function findUserByEmail(email: string) {
  const [user] = await db.select().from(users).where(sql`lower(${users.email}) = ${email.toLowerCase()}`);
  return user;
}

export async function findUserById(id: string) {
  const [user] = await db.select().from(users).where(eq(users.id, id));
  return user;
}

/** Creates an access token + a rotating refresh token. */
async function createSession(user: User) {
  const accessToken = signAccessToken({ sub: user.id, role: user.role });
  const refresh = await issueToken(user.id, 'REFRESH', env.REFRESH_TOKEN_TTL_DAYS * DAY);
  return { accessToken, refreshToken: refresh.token, refreshExpiresAt: refresh.expiresAt, user: toPublicUser(user) };
}

export async function login(email: string, password: string) {
  const user = await findUserByEmail(email);
  // Same error for unknown email / wrong password to avoid user enumeration.
  if (!user?.passwordHash || !(await verifyPassword(password, user.passwordHash))) {
    throw unauthorized('INVALID_CREDENTIALS');
  }
  if (user.status === 'DISABLED') throw forbidden('ACCOUNT_DISABLED');
  if (user.status !== 'ACTIVE') throw forbidden('ACCOUNT_PENDING');
  const [updated] = await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id)).returning();
  return createSession(updated!);
}

export async function refresh(refreshToken: string | undefined) {
  if (!refreshToken) throw unauthorized('NO_REFRESH_TOKEN');
  const row = await findToken(refreshToken, 'REFRESH');
  if (!row) throw unauthorized('INVALID_REFRESH_TOKEN');
  if (row.usedAt) {
    // Reuse of a rotated token: possible theft → revoke every session of the user.
    await revokeTokens(row.userId, 'REFRESH');
    throw unauthorized('INVALID_REFRESH_TOKEN');
  }
  if (!isTokenUsable(row)) throw unauthorized('INVALID_REFRESH_TOKEN');
  const user = await findUserById(row.userId);
  if (!user || user.status !== 'ACTIVE') throw unauthorized('INVALID_REFRESH_TOKEN');
  await markTokenUsed(row.id);
  return createSession(user);
}

export async function logout(refreshToken: string | undefined) {
  if (!refreshToken) return;
  const row = await findToken(refreshToken, 'REFRESH');
  if (row && !row.usedAt) await markTokenUsed(row.id);
}

export async function getInvitation(token: string) {
  const row = await findToken(token, 'INVITATION');
  if (!row) throw notFound('INVITATION_NOT_FOUND');
  if (!isTokenUsable(row)) throw gone('INVITATION_EXPIRED');
  const user = await findUserById(row.userId);
  if (!user || user.status !== 'PENDING') throw gone('INVITATION_EXPIRED');
  return { row, user };
}

export async function acceptInvitation(
  token: string,
  data: { password: string; firstName?: string; lastName?: string; locale?: Locale },
) {
  const { row, user } = await getInvitation(token);
  const [updated] = await db
    .update(users)
    .set({
      passwordHash: await hashPassword(data.password),
      firstName: data.firstName ?? user.firstName,
      lastName: data.lastName ?? user.lastName,
      locale: data.locale ?? user.locale,
      status: 'ACTIVE',
      lastLoginAt: new Date(),
    })
    .where(eq(users.id, user.id))
    .returning();
  await markTokenUsed(row.id);
  await revokeTokens(user.id, 'INVITATION');
  return createSession(updated!);
}

/**
 * Open sign-up: anyone can create a USER account and start charting.
 * The account starts without an instructor (a superadmin assigns one).
 */
export async function register(data: { email: string; password: string; firstName: string; lastName?: string; locale: Locale }) {
  const existing = await findUserByEmail(data.email);
  // An invited person must use the link of their invitation (it carries their instructor)
  if (existing?.status === 'PENDING') throw conflict('EMAIL_INVITED');
  if (existing) throw conflict('EMAIL_IN_USE');
  const [user] = await db
    .insert(users)
    .values({
      email: data.email,
      passwordHash: await hashPassword(data.password),
      firstName: data.firstName,
      lastName: data.lastName ?? '',
      locale: data.locale,
      role: 'USER',
      status: 'ACTIVE',
      lastLoginAt: new Date(),
    })
    .returning();
  return createSession(user!);
}

export async function requestPasswordReset(email: string) {
  const user = await findUserByEmail(email);
  // Always respond OK to avoid revealing which emails exist.
  if (!user || user.status !== 'ACTIVE') return;
  await revokeTokens(user.id, 'PASSWORD_RESET');
  const { token } = await issueToken(user.id, 'PASSWORD_RESET', env.PASSWORD_RESET_TTL_MINUTES * 60_000);
  const mail = passwordResetEmail({
    locale: user.locale,
    name: user.firstName,
    url: `${env.APP_URL}/reset-password/${token}`,
    ttlMinutes: env.PASSWORD_RESET_TTL_MINUTES,
  });
  try {
    await getMailer().send({ to: user.email, ...mail });
  } catch (err) {
    // Same response either way (no account enumeration); the failure is only logged.
    console.error(`✉️  Password reset email to ${user.email} failed:`, err);
  }
}

export async function resetPassword(token: string, password: string) {
  const row = await findToken(token, 'PASSWORD_RESET');
  if (!row || !isTokenUsable(row)) throw badRequest('RESET_TOKEN_INVALID');
  await db.update(users).set({ passwordHash: await hashPassword(password) }).where(eq(users.id, row.userId));
  await markTokenUsed(row.id);
  // Close every open session after a password change.
  await revokeTokens(row.userId, 'REFRESH');
}

export async function changePassword(userId: string, current: string, next: string) {
  const user = await findUserById(userId);
  if (!user?.passwordHash || !(await verifyPassword(current, user.passwordHash))) {
    throw badRequest('INVALID_CURRENT_PASSWORD');
  }
  await db.update(users).set({ passwordHash: await hashPassword(next) }).where(eq(users.id, userId));
}

export async function updateProfile(userId: string, data: { firstName?: string; lastName?: string; locale?: Locale }) {
  const [updated] = await db.update(users).set(data).where(eq(users.id, userId)).returning();
  if (!updated) throw notFound();
  return toPublicUser(updated);
}

/** Permanently deletes the user's own account and all their data (GDPR / App Store 5.1.1(v)). */
export async function deleteOwnAccount(userId: string, password: string) {
  const user = await findUserById(userId);
  if (!user?.passwordHash || !(await verifyPassword(password, user.passwordHash))) {
    throw badRequest('INVALID_CURRENT_PASSWORD');
  }
  // Administrators supervise other people: their account is removed by a superadmin.
  if (user.role !== 'USER') throw forbidden('ADMIN_CANNOT_SELF_DELETE');
  await db.delete(users).where(eq(users.id, userId)); // observations, tokens and messages cascade
}

/** Everything stored about the user, as a portable JSON document (GDPR art. 20). */
export async function exportOwnData(userId: string) {
  const user = await findUserById(userId);
  if (!user) throw notFound();
  const [obs, fb, signed] = await Promise.all([
    db.select().from(observations).where(eq(observations.userId, userId)).orderBy(asc(observations.date)),
    db.select().from(messages).where(eq(messages.userId, userId)).orderBy(asc(messages.createdAt)),
    db
      .select({ code: consents.code, instructorId: consents.instructorId, signerName: consents.signerName, signerSerial: consents.signerSerial, signedAt: consents.signedAt, signedSha256: consents.signedSha256 })
      .from(consents)
      .where(eq(consents.userId, userId)),
  ]);
  return {
    exportedAt: new Date().toISOString(),
    profile: toPublicUser(user),
    observations: obs.map(({ userId: _u, id: _i, ...o }) => o),
    messages: fb.map(({ userId: _u, ...m }) => ({ ...m, mine: m.senderId === userId })),
    /** The signed PDFs can be downloaded from the app; here, their metadata. */
    consents: signed.filter((c) => c.signedAt),
  };
}
