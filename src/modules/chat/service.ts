import { and, asc, count, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '../../db/client.js';
import { messages, users, type User } from '../../db/schema.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { findUserById } from '../auth/service.js';
import { chartMembers, chartUserId } from '../couples/service.js';
import { sendToUser } from '../reminders/service.js';

/*
 * Chat between a user and their instructor (the ADMIN in `users.adminId`).
 * Linked accounts share ONE conversation (keyed by the shared chart's owner): each person
 * writes as themselves. A superadmin can also read and write in any conversation.
 * Read state is per side: users (members) vs staff (instructor / superadmin).
 */

const sender = alias(users, 'sender');

/** Message written by the instructor / a superadmin (or by an account that no longer exists). */
const fromStaff = or(isNull(messages.senderId), sql`${messages.senderId} in (select ${users.id} from ${users} where ${users.role} <> 'USER')`)!;
/** Message written by one of the users of the conversation. */
const fromUsers = sql`${messages.senderId} in (select ${users.id} from ${users} where ${users.role} = 'USER')`;

/** Conversation of a user: the shared chart's owner when accounts are linked. */
export const conversationOf = (userId: string) => chartUserId(userId);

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

  // Push notification to everybody else in the conversation (best effort, never blocks the message)
  const owner = await findUserById(conversationUserId);
  const members = await chartMembers(conversationUserId);
  const recipients = [...members, owner?.adminId].filter((id): id is string => !!id && id !== from.id);
  for (const recipientId of new Set(recipients)) {
    const url = members.includes(recipientId) ? '/messages' : `/admin/messages/${conversationUserId}`;
    void sendToUser(recipientId, { title: `${from.firstName} ${from.lastName}`.trim(), body: preview(text), url, tag: `chat-${conversationUserId}` }).catch(
      (err) => console.error('🔔 Chat push failed:', err),
    );
  }
  return row!;
}

/** Marks as read the messages of the other side (users read staff messages and vice versa). */
export async function markRead(conversationUserId: string, viewer: User) {
  await db
    .update(messages)
    .set({ readAt: new Date() })
    .where(and(eq(messages.userId, conversationUserId), isNull(messages.readAt), viewer.role === 'USER' ? fromStaff : fromUsers));
}

/** Messages from the instructor that the user has not read. */
export async function unreadForUser(userId: string) {
  const [row] = await db
    .select({ total: count() })
    .from(messages)
    .where(and(eq(messages.userId, await conversationOf(userId)), isNull(messages.readAt), fromStaff));
  return row?.total ?? 0;
}

/** Unread messages written by users in each of these conversations (for the instructor's list). */
export async function unreadFromUsers(conversationIds: string[]): Promise<Map<string, number>> {
  if (conversationIds.length === 0) return new Map();
  const rows = await db
    .select({ userId: messages.userId, total: count() })
    .from(messages)
    .where(and(inArray(messages.userId, conversationIds), isNull(messages.readAt), fromUsers))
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
    .where(and(isNull(messages.readAt), fromUsers, scope));
  return row?.total ?? 0;
}

export function assertStaff(user: User | undefined): asserts user is User {
  if (!user || (user.role !== 'ADMIN' && user.role !== 'SUPERADMIN')) throw forbidden();
}
