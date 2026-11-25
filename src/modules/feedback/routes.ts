import { Router } from 'express';
import { authId, requireAuth } from '../../middleware/auth.js';
import { parse } from '../../middleware/validate.js';
import { uuid } from '../schemas.js';
import * as service from './service.js';
import { chartUserId } from '../couples/service.js';

/** Feedback received by the logged-in user from their instructor (admin). */
export const feedbackRouter = Router();
feedbackRouter.use(requireAuth);

feedbackRouter.get('/', async (req, res) => {
  // Comments of the instructor are about the (shared) chart
  res.json({ feedback: await service.listFeedback(await chartUserId(authId(req))) });
});

feedbackRouter.post('/:id/read', async (req, res) => {
  await service.markRead(await chartUserId(authId(req)), parse(uuid, req.params.id));
  res.status(204).end();
});
