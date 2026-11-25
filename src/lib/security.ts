import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import type { Role } from '../db/schema.js';

export interface AccessPayload {
  sub: string;
  role: Role;
}

export const hashPassword = (password: string) => bcrypt.hash(password, env.NODE_ENV === 'test' ? 4 : 12);
export const verifyPassword = (password: string, hash: string) => bcrypt.compare(password, hash);

export function signAccessToken(payload: AccessPayload): string {
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, { expiresIn: env.ACCESS_TOKEN_TTL_MINUTES * 60 });
}

export function verifyAccessToken(token: string): AccessPayload {
  const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET);
  if (typeof decoded === 'string' || typeof decoded.sub !== 'string') throw new Error('Invalid token');
  return { sub: decoded.sub, role: decoded.role as Role };
}

/** Opaque random token (sent to the client) + its SHA-256 hash (stored in DB). */
export function createOpaqueToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
