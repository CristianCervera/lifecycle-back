import { and, desc, eq, isNull } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { feedback, users } from '../../db/schema.js';
import { notFound } from '../../lib/errors.js';

export async function listFeedback(userId: string) {
  return db
    .select({
      id: feedback.id,
      date: feedback.date,
      body: feedback.body,
      readAt: feedback.readAt,
      createdAt: feedback.createdAt,
      author: { id: users.id, firstName: users.firstName, lastName: users.lastName },
    })
    .from(feedback)
    .leftJoin(users, eq(users.id, feedback.authorId))
    .where(eq(feedback.userId, userId))
    .orderBy(desc(feedback.createdAt));
}

export async function createFeedback(authorId: string, userId: string, body: string, date?: string | null) {
  const [row] = await db.insert(feedback).values({ authorId, userId, body: body.trim(), date: date ?? null }).returning();
  return row!;
}

export async function markRead(userId: string, id: string) {
  const updated = await db
    .update(feedback)
    .set({ readAt: new Date() })
    .where(and(eq(feedback.id, id), eq(feedback.userId, userId), isNull(feedback.readAt)))
    .returning({ id: feedback.id });
  if (updated.length === 0) {
    const [exists] = await db.select({ id: feedback.id }).from(feedback).where(and(eq(feedback.id, id), eq(feedback.userId, userId)));
    if (!exists) throw notFound();
  }
}

export async function deleteFeedback(authorId: string, id: string) {
  const deleted = await db
    .delete(feedback)
    .where(and(eq(feedback.id, id), eq(feedback.authorId, authorId)))
    .returning({ id: feedback.id });
  if (deleted.length === 0) throw notFound();
}
