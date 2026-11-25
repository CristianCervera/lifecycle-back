import { Router } from 'express';
import { authId, requireAuth } from '../../middleware/auth.js';
import { parse } from '../../middleware/validate.js';
import { uuid } from '../schemas.js';
import * as service from './service.js';

/** Feedback received by the logged-in user from their instructor (admin). */
export const feedbackRouter = Router();
feedbackRouter.use(requireAuth);

feedbackRouter.get('/', async (req, res) => {
  res.json({ feedback: await service.listFeedback(authId(req)) });
});

feedbackRouter.post('/:id/read', async (req, res) => {
  await service.markRead(authId(req), parse(uuid, req.params.id));
  res.status(204).end();
});
