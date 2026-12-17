import { avatarPath } from '../users.js';
import { and, eq, inArray, or } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { db } from '../../db/client.js';
import { couples, messages, observations, users, type Couple, type User } from '../../db/schema.js';
import { coupleRequestEmail } from '../../emails/templates.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { getMailer } from '../../lib/mailer.js';
import { findUserByEmail, findUserById } from '../auth/service.js';

const member = (userId: string) => or(eq(couples.requesterId, userId), eq(couples.partnerId, userId))!;

export async function acceptedCouple(userId: string): Promise<Couple | undefined> {
  const [row] = await db.select().from(couples).where(and(member(userId), eq(couples.status, 'ACCEPTED')));
  return row;
}

/**
 * The user whose chart this user works on: their partner's if they share the partner's chart,
 * otherwise their own. Every chart read/write goes through here.
 */
export async function chartUserId(userId: string): Promise<string> {
  return (await acceptedCouple(userId))?.chartOwnerId ?? userId;
}

/** Same as chartUserId for many users at once. */
export async function chartUserIds(userIds: string[]): Promise<Map<string, string>> {
  const map = new Map(userIds.map((id) => [id, id]));
  if (userIds.length === 0) return map;
  const rows = await db
    .select()
    .from(couples)
    .where(and(eq(couples.status, 'ACCEPTED'), or(inArray(couples.requesterId, userIds), inArray(couples.partnerId, userIds))));
  for (const c of rows) {
    map.set(c.requesterId, c.chartOwnerId);
    map.set(c.partnerId, c.chartOwnerId);
  }
  return map;
}

const person = (u: User) => ({ id: u.id, firstName: u.firstName, lastName: u.lastName, email: u.email, avatarPath: avatarPath(u) });

async function describe(c: Couple, viewerId: string) {
  const otherId = c.requesterId === viewerId ? c.partnerId : c.requesterId;
  const other = await findUserById(otherId);
  return {
    id: c.id,
    status: c.status,
    isRequester: c.requesterId === viewerId,
    /** True when the shared chart is the viewer's own chart. */
    ownsChart: c.chartOwnerId === viewerId,
    partner: other ? person(other) : null,
    createdAt: c.createdAt,
    acceptedAt: c.acceptedAt,
  };
}

/** Current couple (accepted, or the request I sent) and the requests I received. */
export async function getCoupleState(userId: string) {
  const rows = await db.select().from(couples).where(member(userId));
  const current = rows.find((c) => c.status === 'ACCEPTED') ?? rows.find((c) => c.status === 'PENDING' && c.requesterId === userId);
  const incoming = rows.filter((c) => c.status === 'PENDING' && c.partnerId === userId);
  return {
    couple: current ? await describe(current, userId) : null,
    incoming: await Promise.all(incoming.map((c) => describe(c, userId))),
  };
}

async function assertFree(userId: string, code: string) {
  const [busy] = await db
    .select({ id: couples.id })
    .from(couples)
    .where(and(member(userId), or(eq(couples.status, 'ACCEPTED'), eq(couples.requesterId, userId))!));
  if (busy) throw conflict(code);
}

/**
 * Whose chart becomes the shared one: the account that has records. If both or neither
 * have them, the one who sent the request.
 */
async function pickChartOwner(requesterId: string, partnerId: string) {
  const [requesterHas, partnerHas] = await Promise.all(
    [requesterId, partnerId].map(async (id) => (await db.$count(observations, eq(observations.userId, id))) > 0),
  );
  return !requesterHas && partnerHas ? partnerId : requesterId;
}

export async function requestCouple(userId: string, data: { email: string }) {
  const me = await findUserById(userId);
  if (!me || me.role !== 'USER') throw forbidden();
  const partner = await findUserByEmail(data.email);
  if (!partner || partner.role !== 'USER' || partner.status !== 'ACTIVE') throw notFound('PARTNER_NOT_FOUND');
  if (partner.id === me.id) throw badRequest('PARTNER_IS_SELF');
  await assertFree(me.id, 'ALREADY_IN_COUPLE');
  if (await acceptedCouple(partner.id)) throw conflict('PARTNER_IN_COUPLE');

  const [row] = await db
    .insert(couples)
    .values({
      requesterId: me.id,
      partnerId: partner.id,
      // Provisional: decided again when the link is accepted
      chartOwnerId: await pickChartOwner(me.id, partner.id),
    })
    .returning();

  // Best effort: the request is also visible in the app.
  try {
    const mail = coupleRequestEmail({
      locale: partner.locale,
      name: partner.firstName,
      requesterName: `${me.firstName} ${me.lastName}`.trim(),
      url: `${env.APP_URL}/settings`,
    });
    await getMailer().send({ to: partner.email, ...mail });
  } catch (err) {
    console.error('✉️  Couple request email failed:', err);
  }
  return describe(row!, userId);
}

async function incomingRequest(userId: string, id: string) {
  const [row] = await db
    .select()
    .from(couples)
    .where(and(eq(couples.id, id), eq(couples.partnerId, userId), eq(couples.status, 'PENDING')));
  if (!row) throw notFound('REQUEST_NOT_FOUND');
  return row;
}

export async function acceptCouple(userId: string, id: string) {
  const row = await incomingRequest(userId, id);
  if (await acceptedCouple(userId)) throw conflict('ALREADY_IN_COUPLE');
  if (await acceptedCouple(row.requesterId)) throw conflict('PARTNER_IN_COUPLE');
  const chartOwnerId = await pickChartOwner(row.requesterId, row.partnerId);
  const otherId = chartOwnerId === row.requesterId ? row.partnerId : row.requesterId;
  const [owner, other] = await Promise.all([findUserById(chartOwnerId), findUserById(otherId)]);
  // Both accounts work with the same instructor (the chart owner's, or else the other one's)
  const instructorId = owner?.adminId ?? other?.adminId ?? null;
  const [accepted] = await db.transaction(async (tx) => {
    const updated = await tx
      .update(couples)
      .set({ status: 'ACCEPTED', acceptedAt: new Date(), chartOwnerId })
      .where(eq(couples.id, id))
      .returning();
    if (instructorId) await tx.update(users).set({ adminId: instructorId }).where(or(eq(users.id, chartOwnerId), eq(users.id, otherId))!);
    // One shared conversation with the instructor: the other account's messages join it
    await tx.update(messages).set({ userId: chartOwnerId }).where(eq(messages.userId, otherId));
    // Any other pending request involving either of them is no longer valid.
    await tx
      .delete(couples)
      .where(
        and(
          eq(couples.status, 'PENDING'),
          or(member(userId), member(row.requesterId))!,
        ),
      );
    return updated;
  });
  return describe(accepted!, userId);
}

export async function declineCouple(userId: string, id: string) {
  await incomingRequest(userId, id);
  await db.delete(couples).where(eq(couples.id, id));
}

/** Cancels my pending request or ends the couple. The chart stays with its owner. */
export async function leaveCouple(userId: string) {
  const deleted = await db
    .delete(couples)
    .where(and(member(userId), or(eq(couples.status, 'ACCEPTED'), eq(couples.requesterId, userId))!))
    .returning({ id: couples.id });
  if (deleted.length === 0) throw notFound();
}

/** Members of the conversation / shared chart of `chartOwnerId` (1 or 2 user ids). */
export async function chartMembers(chartOwnerId: string): Promise<string[]> {
  const c = await acceptedCouple(chartOwnerId);
  return c && c.chartOwnerId === chartOwnerId ? [c.requesterId, c.partnerId] : [chartOwnerId];
}

/** Linked account shown to instructors in the user page. */
export async function partnerOf(userId: string) {
  const c = await acceptedCouple(userId);
  if (!c) return null;
  const other = await findUserById(c.requesterId === userId ? c.partnerId : c.requesterId);
  return other ? { ...person(other), sharesTheirChart: c.chartOwnerId === other.id } : null;
}
