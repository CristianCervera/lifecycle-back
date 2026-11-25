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
  secure: env.NODE_ENV === 'production',
  sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
  path: '/api/auth',
});

function sendSession(res: Response, session: Awaited<ReturnType<typeof auth.login>>) {
  res.cookie(REFRESH_COOKIE, session.refreshToken, { ...cookieOptions(), expires: session.refreshExpiresAt });
  res.json({ accessToken: session.accessToken, user: session.user });
}

const limiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: env.NODE_ENV === 'test' ? 1000 : 50,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

export const authRouter = Router();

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
