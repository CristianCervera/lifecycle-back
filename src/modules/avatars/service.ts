import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { avatars, users } from '../../db/schema.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { toPublicUser } from '../users.js';

/** The app sends a 512×512 image already compressed; this is a generous ceiling. */
export const MAX_AVATAR_BYTES = 1024 * 1024;

/** Detects the format from the file signature (the Content-Type header is not trusted). */
export function imageType(file: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (file.length >= 3 && file[0] === 0xff && file[1] === 0xd8 && file[2] === 0xff) return 'image/jpeg';
  if (file.length >= 8 && file.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (file.length >= 12 && file.toString('ascii', 0, 4) === 'RIFF' && file.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export async function setAvatar(userId: string, file: Buffer) {
  if (!file.length) throw badRequest('NOT_AN_IMAGE');
  if (file.length > MAX_AVATAR_BYTES) throw badRequest('IMAGE_TOO_LARGE');
  const mimeType = imageType(file);
  if (!mimeType) throw badRequest('NOT_AN_IMAGE');
  const token = randomBytes(24).toString('base64url');
  const user = await db.transaction(async (tx) => {
    await tx
      .insert(avatars)
      .values({ userId, mimeType, data: file })
      .onConflictDoUpdate({ target: avatars.userId, set: { mimeType, data: file, updatedAt: new Date() } });
    const [row] = await tx.update(users).set({ avatarToken: token }).where(eq(users.id, userId)).returning();
    return row;
  });
  if (!user) throw notFound();
  return toPublicUser(user);
}

export async function removeAvatar(userId: string) {
  await db.delete(avatars).where(eq(avatars.userId, userId));
  const [user] = await db.update(users).set({ avatarToken: null }).where(eq(users.id, userId)).returning();
  if (!user) throw notFound();
  return toPublicUser(user);
}

/** Photo by its secret token (the URL changes with every upload, so it can be cached forever). */
export async function avatarByToken(token: string) {
  const [row] = await db
    .select({ mimeType: avatars.mimeType, data: avatars.data })
    .from(users)
    .innerJoin(avatars, eq(avatars.userId, users.id))
    .where(eq(users.avatarToken, token));
  if (!row) throw notFound();
  return row;
}
