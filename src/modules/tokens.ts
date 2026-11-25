import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../db/client.js';
import { tokens } from '../db/schema.js';
import { createOpaqueToken, hashToken } from '../lib/security.js';

type TokenType = 'INVITATION' | 'PASSWORD_RESET' | 'REFRESH';

export async function issueToken(userId: string, type: TokenType, ttlMs: number) {
  const { token, hash } = createOpaqueToken();
  const expiresAt = new Date(Date.now() + ttlMs);
  await db.insert(tokens).values({ userId, type, tokenHash: hash, expiresAt });
  return { token, expiresAt };
}

/** Invalidates every pending token of the given type for a user. */
export async function revokeTokens(userId: string, type: TokenType) {
  await db
    .update(tokens)
    .set({ usedAt: new Date() })
    .where(and(eq(tokens.userId, userId), eq(tokens.type, type), isNull(tokens.usedAt)));
}

export async function findToken(token: string, type: TokenType) {
  const [row] = await db
    .select()
    .from(tokens)
    .where(and(eq(tokens.tokenHash, hashToken(token)), eq(tokens.type, type)));
  return row;
}

export const isTokenUsable = (row: { usedAt: Date | null; expiresAt: Date }) =>
  !row.usedAt && row.expiresAt.getTime() > Date.now();

export async function markTokenUsed(id: string) {
  await db.update(tokens).set({ usedAt: new Date() }).where(eq(tokens.id, id));
}
