import { Router } from 'express';
import { z } from 'zod';
import { authId, requireAuth } from '../../middleware/auth.js';
import { parse } from '../../middleware/validate.js';
import { email, uuid } from '../schemas.js';
import * as service from './service.js';

export const coupleRouter = Router();
coupleRouter.use(requireAuth);

coupleRouter.get('/', async (req, res) => {
  res.json(await service.getCoupleState(authId(req)));
});

coupleRouter.post('/requests', async (req, res) => {
  const body = parse(
    z.object({ email, relationship: z.enum(['MARRIED', 'PARTNER']), chartOwner: z.enum(['ME', 'PARTNER']) }),
    req.body,
  );
  res.status(201).json({ couple: await service.requestCouple(authId(req), body) });
});

coupleRouter.post('/requests/:id/accept', async (req, res) => {
  res.json({ couple: await service.acceptCouple(authId(req), parse(uuid, req.params.id)) });
});

coupleRouter.post('/requests/:id/decline', async (req, res) => {
  await service.declineCouple(authId(req), parse(uuid, req.params.id));
  res.status(204).end();
});

coupleRouter.delete('/', async (req, res) => {
  await service.leaveCouple(authId(req));
  res.status(204).end();
});
