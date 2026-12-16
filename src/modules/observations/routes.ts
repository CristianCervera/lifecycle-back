import { Router } from 'express';
import { z } from 'zod';
import { authId, requireAuth } from '../../middleware/auth.js';
import { parse } from '../../middleware/validate.js';
import { isoDate } from '../schemas.js';
import { MUCUS_TYPES, SYMBOLS, type MucusType } from '../../domain/billings.js';

const mucus = z.enum(MUCUS_TYPES as [MucusType, ...MucusType[]]);
import * as service from './service.js';
import { chartUserId } from '../couples/service.js';
import { getBip } from './charting.js';
import { chartPdf, exportQuerySchema } from './export.js';
import { sendPdf } from '../consent/routes.js';
import { findUserById } from '../auth/service.js';

export const bipSchema = z.object({
  sensation: z.enum(['DRY', 'MOIST', 'WET', 'SLIPPERY']),
  mucus,
});

export const observationSchema = z.object({
  bleeding: z.enum(['NONE', 'SPOTTING', 'LIGHT', 'MODERATE', 'HEAVY']).default('NONE'),
  sensation: z.enum(['DRY', 'MOIST', 'WET', 'SLIPPERY']).default('DRY'),
  mucus: mucus.default('NONE'),
  peak: z.boolean().default(false),
  intercourse: z.boolean().default(false),
  notes: z.string().max(1000).nullish(),
  sensationText: z.string().max(200).nullish(),
  mucusText: z.string().max(200).nullish(),
  symbol: z.enum(SYMBOLS).nullish(),
  startsCycle: z.boolean().default(false),
});

export const rangeSchema = z.object({ from: isoDate.optional(), to: isoDate.optional() });
export const cyclesQuerySchema = z.object({
  today: isoDate.optional(),
  limit: z.coerce.number().int().min(1).max(60).optional(),
});

export const observationsRouter = Router();
observationsRouter.use(requireAuth);

observationsRouter.get('/', async (req, res) => {
  const range = parse(rangeSchema, req.query);
  res.json({ observations: await service.listObservations(await chartUserId(authId(req)), range) });
});

observationsRouter.put('/:date', async (req, res) => {
  const date = parse(isoDate, req.params.date);
  const data = parse(observationSchema, req.body);
  res.json({ observation: await service.upsertObservation(await chartUserId(authId(req)), date, data) });
});

observationsRouter.delete('/:date', async (req, res) => {
  const date = parse(isoDate, req.params.date);
  await service.deleteObservation(await chartUserId(authId(req)), date);
  res.status(204).end();
});

export const cyclesRouter = Router();
cyclesRouter.use(requireAuth);

cyclesRouter.get('/', async (req, res) => {
  const q = parse(cyclesQuerySchema, req.query);
  res.json(await service.getCycles(await chartUserId(authId(req)), q.today, q.limit));
});

/** The user's Basic Infertile Pattern (PBI): read-only for the user, set by their instructor. */
export const chartingRouter = Router();
chartingRouter.use(requireAuth);

/** Chart as PDF, one page per month (?from=YYYY-MM&to=YYYY-MM). */
cyclesRouter.get('/pdf', async (req, res) => {
  const q = parse(exportQuerySchema, req.query);
  const me = await findUserById(authId(req));
  const out = await chartPdf(await chartUserId(authId(req)), q, me?.locale ?? 'es');
  sendPdf(res, out.pdf, out.filename, false);
});

chartingRouter.get('/', async (req, res) => {
  res.json({ bip: await getBip(await chartUserId(authId(req))) });
});
