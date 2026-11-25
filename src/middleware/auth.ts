import type { NextFunction, Request, Response } from 'express';
import { forbidden, unauthorized } from '../lib/errors.js';
import { verifyAccessToken, type AccessPayload } from '../lib/security.js';
import type { Role } from '../db/schema.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AccessPayload;
    }
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw unauthorized();
  try {
    req.auth = verifyAccessToken(header.slice(7));
  } catch {
    throw unauthorized('TOKEN_INVALID');
  }
  next();
}

export const requireRole =
  (...roles: Role[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth || !roles.includes(req.auth.role)) throw forbidden();
    next();
  };

/** Returns the authenticated user id (use only behind requireAuth). */
export const authId = (req: Request) => {
  if (!req.auth) throw unauthorized();
  return req.auth.sub;
};
