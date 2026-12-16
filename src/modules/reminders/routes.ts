import { timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { isValidTimeZone, TIME_RE } from '../../domain/reminders.js';
import { notFound, unauthorized } from '../../lib/errors.js';
import { getVapidKeys } from '../../lib/push.js';
import { authId, requireAuth } from '../../middleware/auth.js';
import { parse } from '../../middleware/validate.js';
import { findUserById } from '../auth/service.js';
import * as service from './service.js';
import { runAppointmentReminders } from '../appointments/service.js';

const subscriptionSchema = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({ p256dh: z.string().min(1).max(255), auth: z.string().min(1).max(255) }),
});

export const pushRouter = Router();
pushRouter.use(requireAuth);

pushRouter.get('/public-key', async (_req, res) => {
  res.json({ publicKey: (await getVapidKeys()).publicKey });
});

pushRouter.post('/subscriptions', async (req, res) => {
  const body = parse(subscriptionSchema, req.body);
  await service.saveSubscription(authId(req), {
    endpoint: body.endpoint,
    p256dh: body.keys.p256dh,
    auth: body.keys.auth,
    userAgent: req.get('user-agent')?.slice(0, 255),
  });
  res.status(201).json({ ok: true });
});

pushRouter.delete('/subscriptions', async (req, res) => {
  const body = parse(z.object({ endpoint: z.string().url().max(2000) }), req.body);
  await service.deleteSubscription(authId(req), body.endpoint);
  res.status(204).end();
});

export const remindersRouter = Router();
remindersRouter.use(requireAuth);

remindersRouter.get('/', async (req, res) => {
  res.json(await service.getSettings(authId(req)));
});

remindersRouter.put('/', async (req, res) => {
  const body = parse(
    z.object({
      enabled: z.boolean(),
      time: z.string().regex(TIME_RE, 'HH:MM'),
      timeZone: z.string().max(64).refine(isValidTimeZone, 'Invalid time zone'),
    }),
    req.body,
  );
  res.json(await service.updateSettings(authId(req), body));
});

remindersRouter.post('/test', async (req, res) => {
  const user = await findUserById(authId(req));
  if (!user) throw notFound();
  res.json({ delivered: await service.sendTest(user.id, user.locale) });
});

/** Called by an external scheduler (e.g. cron-job.org) with `Authorization: Bearer <CRON_SECRET>`. */
export const internalRouter = Router();

internalRouter.post('/reminders/run', async (req, res) => {
  if (!env.CRON_SECRET) throw notFound();
  const given = Buffer.from(req.get('authorization')?.replace(/^Bearer /, '') ?? '');
  const expected = Buffer.from(env.CRON_SECRET);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw unauthorized();
  res.json({ ...(await service.runDueReminders()), appointments: await runAppointmentReminders() });
});
