import { and, asc, eq, gte, lte } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { dayNotes, users } from '../../db/schema.js';

/** Instructor notes of a chart, optionally within a date range. */
export async function listNotes(chartOwnerId: string, range: { from?: string; to?: string } = {}) {
  const rows = await db
    .select({ date: dayNotes.date, body: dayNotes.body, updatedAt: dayNotes.updatedAt, authorId: dayNotes.authorId, firstName: users.firstName, lastName: users.lastName })
    .from(dayNotes)
    .leftJoin(users, eq(users.id, dayNotes.authorId))
    .where(
      and(
        eq(dayNotes.userId, chartOwnerId),
        range.from ? gte(dayNotes.date, range.from) : undefined,
        range.to ? lte(dayNotes.date, range.to) : undefined,
      ),
    )
    .orderBy(asc(dayNotes.date));
  return rows.map(({ authorId, firstName, lastName, ...n }) => ({
    ...n,
    author: authorId ? { id: authorId, firstName: firstName ?? '', lastName: lastName ?? '' } : null,
  }));
}

/** Writes the note of a day; an empty text deletes it. */
export async function saveNote(chartOwnerId: string, date: string, body: string, authorId: string) {
  const text = body.trim();
  if (!text) {
    await db.delete(dayNotes).where(and(eq(dayNotes.userId, chartOwnerId), eq(dayNotes.date, date)));
    return null;
  }
  const now = new Date();
  await db
    .insert(dayNotes)
    .values({ userId: chartOwnerId, date, body: text, authorId, updatedAt: now })
    .onConflictDoUpdate({ target: [dayNotes.userId, dayNotes.date], set: { body: text, authorId, updatedAt: now } });
  return (await listNotes(chartOwnerId, { from: date, to: date }))[0] ?? null;
}
