import { and, asc, count, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '../../db/client.js';
import { messages, users, type User } from '../../db/schema.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { findUserById } from '../auth/service.js';
import { sendToUser } from '../reminders/service.js';

/*
 * Chat between each USER and their instructor (the ADMIN in `users.adminId`).
 * A superadmin can also read and write in any conversation.
 */

const sender = alias(users, 'sender');

export interface ChatMessage {
  id: string;
  body: string;
  date: string | null;
  createdAt: Date;
  readAt: Date | null;
  /** Written by the person asking. */
  mine: boolean;
  sender: { id: string; firstName: string; lastName: string; role: User['role'] } | null;
}

export async function listMessages(conversationUserId: string, viewerId: string): Promise<ChatMessage[]> {
  const rows = await db
    .select({ m: messages, s: { id: sender.id, firstName: sender.firstName, lastName: sender.lastName, role: sender.role } })
    .from(messages)
    .leftJoin(sender, eq(sender.id, messages.senderId))
    .where(eq(messages.userId, conversationUserId))
    .orderBy(asc(messages.createdAt))
    .limit(500);
  return rows.map(({ m, s }) => ({
    id: m.id,
    body: m.body,
    date: m.date,
    createdAt: m.createdAt,
    readAt: m.readAt,
    mine: m.senderId === viewerId,
    sender: s?.id ? s : null,
  }));
}

/** Instructor of a user, or null if they have none (then the chat is not available). */
export async function instructorOf(user: User) {
  if (!user.adminId) return null;
  const instructor = await findUserById(user.adminId);
  return instructor && instructor.status !== 'DISABLED' ? instructor : null;
}

const preview = (body: string) => (body.length > 120 ? `${body.slice(0, 117)}…` : body);

export async function sendMessage(conversationUserId: string, from: User, body: string, date: string | null) {
  const text = body.trim();
  if (!text) throw badRequest('EMPTY_MESSAGE');
  const [row] = await db.insert(messages).values({ userId: conversationUserId, senderId: from.id, body: text, date }).returning();

  // Push notification to the other side (best effort, never blocks the message)
  const conversationUser = from.id === conversationUserId ? from : await findUserById(conversationUserId);
  const recipientId = from.id === conversationUserId ? conversationUser?.adminId : conversationUserId;
  if (recipientId) {
    const url = from.id === conversationUserId ? `/admin/users/${conversationUserId}` : '/messages';
    void sendToUser(recipientId, { title: `${from.firstName} ${from.lastName}`.trim(), body: preview(text), url, tag: `chat-${conversationUserId}` }).catch(
      (err) => console.error('🔔 Chat push failed:', err),
    );
  }
  return row!;
}

/** Marks as read the messages the viewer received in this conversation. */
export async function markRead(conversationUserId: string, viewerId: string) {
  const fromOtherSide =
    viewerId === conversationUserId
      ? or(isNull(messages.senderId), ne(messages.senderId, viewerId))! // staff messages
      : eq(messages.senderId, conversationUserId); // the user's messages
  await db
    .update(messages)
    .set({ readAt: new Date() })
    .where(and(eq(messages.userId, conversationUserId), isNull(messages.readAt), fromOtherSide));
}

/** Messages from the instructor that the user has not read. */
export async function unreadForUser(userId: string) {
  const [row] = await db
    .select({ total: count() })
    .from(messages)
    .where(and(eq(messages.userId, userId), isNull(messages.readAt), or(isNull(messages.senderId), ne(messages.senderId, userId))!));
  return row?.total ?? 0;
}

/** Unread messages written by each of these users (for the instructor's list). */
export async function unreadFromUsers(userIds: string[]): Promise<Map<string, number>> {
  if (userIds.length === 0) return new Map();
  const rows = await db
    .select({ userId: messages.userId, total: count() })
    .from(messages)
    .where(and(inArray(messages.userId, userIds), isNull(messages.readAt), eq(messages.senderId, messages.userId)))
    .groupBy(messages.userId);
  return new Map(rows.map((r) => [r.userId, r.total]));
}

export async function deleteMessage(id: string, viewerId: string) {
  const deleted = await db
    .delete(messages)
    .where(and(eq(messages.id, id), eq(messages.senderId, viewerId)))
    .returning({ id: messages.id });
  if (deleted.length === 0) throw notFound();
}

/** Total unread messages from users for a staff member (for the menu badge). */
export async function unreadForStaff(staff: User) {
  const scope =
    staff.role === 'SUPERADMIN'
      ? sql`true`
      : sql`${messages.userId} in (select ${users.id} from ${users} where ${users.adminId} = ${staff.id})`;
  const [row] = await db
    .select({ total: count() })
    .from(messages)
    .where(and(isNull(messages.readAt), eq(messages.senderId, messages.userId), scope));
  return row?.total ?? 0;
}

export function assertStaff(user: User | undefined): asserts user is User {
  if (!user || (user.role !== 'ADMIN' && user.role !== 'SUPERADMIN')) throw forbidden();
}
