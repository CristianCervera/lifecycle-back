import { Router, type Response } from 'express';
import { z } from 'zod';
import { isValidTimeZone } from '../../domain/reminders.js';
import { forbidden, notFound } from '../../lib/errors.js';
import { authId, requireAuth } from '../../middleware/auth.js';
import { parse } from '../../middleware/validate.js';
import { uuid } from '../schemas.js';
import { findUserById } from '../auth/service.js';
import * as service from './service.js';

export const appointmentSchema = z.object({
  startsAt: z.string().datetime({ offset: true }).transform((v) => new Date(v)),
  durationMinutes: z.number().int().min(15).max(240).default(60),
  timeZone: z.string().max(64).refine(isValidTimeZone, 'Invalid time zone').default('Europe/Madrid'),
  location: z.string().trim().max(200).nullish(),
  meetingUrl: z
    .string()
    .trim()
    .max(500)
    .refine((v) => v === '' || /^https:\/\/[^\s]+$/i.test(v), 'Must be an https link')
    .nullish(),
  notes: z.string().trim().max(1000).nullish(),
});

export function sendIcs(res: Response, ics: string, filename?: string) {
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Cache-Control', 'private, max-age=300');
  if (filename) res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(ics);
}

/** The user's appointments with their instructor. */
export const appointmentsRouter = Router();
appointmentsRouter.use(requireAuth);

appointmentsRouter.get('/', async (req, res) => {
  res.json({ appointments: await service.listForUser(authId(req)) });
});

appointmentsRouter.get('/:id/ics', async (req, res) => {
  const a = await service.findAppointment(parse(uuid, req.params.id));
  const viewer = await findUserById(authId(req));
  if (!viewer) throw notFound();
  const allowed = a.instructorId === viewer.id || viewer.role === 'SUPERADMIN' || (await service.isMember(a, viewer.id));
  if (!allowed) throw notFound();
  sendIcs(res, await service.singleEvent(a, viewer), 'cita.ics');
});

/** Private calendar feed to subscribe from the phone (the token in the URL is the credential). */
export const calendarRouter = Router();

calendarRouter.get('/feed', requireAuth, async (req, res) => {
  res.json(await service.feedUrl(authId(req)));
});

calendarRouter.post('/feed/reset', requireAuth, async (req, res) => {
  res.json(await service.feedUrl(authId(req), true));
});

calendarRouter.get('/:file', async (req, res) => {
  const match = /^([A-Za-z0-9_-]{20,})\.ics$/.exec(String(req.params.file));
  if (!match) throw notFound();
  sendIcs(res, await service.calendarFeed(match[1]!));
});

