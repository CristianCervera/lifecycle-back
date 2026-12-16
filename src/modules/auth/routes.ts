import { Router, type CookieOptions, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { notFound } from '../../lib/errors.js';
import { authId, requireAuth } from '../../middleware/auth.js';
import { parse } from '../../middleware/validate.js';
import { email, locale, name, password } from '../schemas.js';
import { toPublicUser } from '../users.js';
import * as auth from './service.js';

export const REFRESH_COOKIE = 'lc_rt';

const cookieOptions = (): CookieOptions => ({
  httpOnly: true,
  secure: env.NODE_ENV === 'production' || env.COOKIE_SAMESITE === 'none',
  sameSite: env.COOKIE_SAMESITE,
  path: '/api/auth',
});

function sendSession(res: Response, session: Awaited<ReturnType<typeof auth.login>>) {
  res.cookie(REFRESH_COOKIE, session.refreshToken, { ...cookieOptions(), expires: session.refreshExpiresAt });
  res.json({ accessToken: session.accessToken, user: session.user });
}

/**
 * Brute-force protection keyed by the targeted account (email / token) plus the client IP,
 * so users behind the same proxy or NAT do not share a single bucket.
 */
const limiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: env.NODE_ENV === 'test' ? 1000 : 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => {
    const target = String(req.body?.email ?? req.params?.token ?? req.body?.token ?? '').toLowerCase().slice(0, 200);
    return `${target}|${req.ip ?? ''}`;
  },
});

/** Sign-ups per IP, on top of the per-email limiter. */
const signupLimiter = rateLimit({
  windowMs: 60 * 60_000,
  limit: env.NODE_ENV === 'test' ? 1000 : 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

export const authRouter = Router();

authRouter.post('/register', signupLimiter, limiter, async (req, res) => {
  const body = parse(
    z.object({ email, password, firstName: name, lastName: z.string().trim().max(100).optional(), locale: locale.default('es') }),
    req.body,
  );
  const session = await auth.register(body);
  res.status(201);
  sendSession(res, session);
});

authRouter.post('/login', limiter, async (req, res) => {
  const body = parse(z.object({ email, password: z.string().min(1) }), req.body);
  sendSession(res, await auth.login(body.email, body.password));
});

authRouter.post('/refresh', async (req, res) => {
  try {
    sendSession(res, await auth.refresh(req.cookies?.[REFRESH_COOKIE]));
  } catch (err) {
    res.clearCookie(REFRESH_COOKIE, cookieOptions());
    throw err;
  }
});

authRouter.post('/logout', async (req, res) => {
  await auth.logout(req.cookies?.[REFRESH_COOKIE]);
  res.clearCookie(REFRESH_COOKIE, cookieOptions());
  res.status(204).end();
});

authRouter.get('/invitations/:token', async (req, res) => {
  const { user } = await auth.getInvitation(String(req.params.token));
  res.json({ email: user.email, firstName: user.firstName, lastName: user.lastName, locale: user.locale });
});

authRouter.post('/invitations/:token/accept', limiter, async (req, res) => {
  const body = parse(
    z.object({ password, firstName: name.optional(), lastName: z.string().trim().max(100).optional(), locale: locale.optional() }),
    req.body,
  );
  sendSession(res, await auth.acceptInvitation(String(req.params.token), body));
});

authRouter.post('/forgot-password', limiter, async (req, res) => {
  const body = parse(z.object({ email }), req.body);
  await auth.requestPasswordReset(body.email);
  res.status(202).json({ ok: true });
});

authRouter.post('/reset-password', limiter, async (req, res) => {
  const body = parse(z.object({ token: z.string().min(10), password }), req.body);
  await auth.resetPassword(body.token, body.password);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const user = await auth.findUserById(authId(req));
  if (!user) throw notFound();
  res.json({ user: toPublicUser(user) });
});

authRouter.patch('/me', requireAuth, async (req, res) => {
  const body = parse(
    z.object({ firstName: name.optional(), lastName: z.string().trim().max(100).optional(), locale: locale.optional() }),
    req.body,
  );
  res.json({ user: await auth.updateProfile(authId(req), body) });
});

authRouter.post('/me/password', requireAuth, async (req, res) => {
  const body = parse(z.object({ currentPassword: z.string().min(1), newPassword: password }), req.body);
  await auth.changePassword(authId(req), body.currentPassword, body.newPassword);
  res.json({ ok: true });
});

authRouter.get('/me/export', requireAuth, async (req, res) => {
  const data = await auth.exportOwnData(authId(req));
  res.setHeader('Content-Disposition', `attachment; filename="lifecycle-${data.exportedAt.slice(0, 10)}.json"`);
  res.json(data);
});

authRouter.delete('/me', requireAuth, async (req, res) => {
  const body = parse(z.object({ password: z.string().min(1) }), req.body);
  await auth.deleteOwnAccount(authId(req), body.password);
  res.clearCookie(REFRESH_COOKIE, cookieOptions());
  res.status(204).end();
});
