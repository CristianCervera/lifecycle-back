import { Router } from 'express';
import { z } from 'zod';
import { authId, requireAuth, requireRole } from '../../middleware/auth.js';
import { parse } from '../../middleware/validate.js';
import { findUserById } from '../auth/service.js';
import { chartUserId, partnerOf } from '../couples/service.js';
import * as feedback from '../feedback/service.js';
import * as observations from '../observations/service.js';
import { bipSchema, cyclesQuerySchema, rangeSchema } from '../observations/routes.js';
import { getBip, setBip } from '../observations/charting.js';
import { email, isoDate, locale, name, uuid } from '../schemas.js';
import { toPublicUser } from '../users.js';
import * as admin from './service.js';

export const adminRouter = Router();
adminRouter.use(requireAuth, requireRole('ADMIN', 'SUPERADMIN'));

const todayQuery = z.object({ today: isoDate.optional() });

adminRouter.get('/stats', async (req, res) => {
  const { today } = parse(todayQuery, req.query);
  res.json(await admin.getStats(authId(req), today));
});

adminRouter.get('/users', async (req, res) => {
  const q = parse(
    z.object({ today: isoDate.optional(), role: z.enum(['USER', 'ADMIN']).optional(), adminId: uuid.optional() }),
    req.query,
  );
  res.json({ users: await admin.listUsers(authId(req), { role: q.role, adminId: q.adminId }, q.today) });
});

adminRouter.get('/instructors', async (req, res) => {
  res.json({ instructors: await admin.listInstructors(authId(req)) });
});

adminRouter.post('/users', async (req, res) => {
  const body = parse(
    z.object({
      email,
      firstName: name,
      lastName: z.string().trim().max(100).optional(),
      locale: locale.default('es'),
      role: z.enum(['USER', 'ADMIN']).optional(),
      adminId: uuid.nullish(),
    }),
    req.body,
  );
  res.status(201).json(await admin.createUser(authId(req), body));
});

adminRouter.get('/users/:id', async (req, res) => {
  const user = await admin.getManagedUser(authId(req), parse(uuid, req.params.id));
  const instructor = user.adminId ? await findUserById(user.adminId) : undefined;
  res.json({
    user: toPublicUser(user),
    instructor: instructor ? { id: instructor.id, firstName: instructor.firstName, lastName: instructor.lastName } : null,
    partner: await partnerOf(user.id),
  });
});

adminRouter.patch('/users/:id', async (req, res) => {
  const body = parse(
    z.object({
      status: z.enum(['ACTIVE', 'DISABLED']).optional(),
      firstName: name.optional(),
      lastName: z.string().trim().max(100).optional(),
      email: email.optional(),
      locale: locale.optional(),
      role: z.enum(['USER', 'ADMIN']).optional(),
      adminId: uuid.nullable().optional(),
    }),
    req.body,
  );
  res.json(await admin.updateUser(authId(req), parse(uuid, req.params.id), body));
});

adminRouter.delete('/users/:id', async (req, res) => {
  await admin.deleteUser(authId(req), parse(uuid, req.params.id));
  res.status(204).end();
});

adminRouter.post('/users/:id/resend-invitation', async (req, res) => {
  res.json(await admin.resendInvitation(authId(req), parse(uuid, req.params.id)));
});

adminRouter.get('/users/:id/observations', async (req, res) => {
  const user = await admin.getManagedUser(authId(req), parse(uuid, req.params.id));
  res.json({ observations: await observations.listObservations(await chartUserId(user.id), parse(rangeSchema, req.query)) });
});

adminRouter.get('/users/:id/cycles', async (req, res) => {
  const user = await admin.getManagedUser(authId(req), parse(uuid, req.params.id));
  const q = parse(cyclesQuerySchema, req.query);
  res.json(await observations.getCycles(await chartUserId(user.id), q.today, q.limit));
});

adminRouter.get('/users/:id/charting', async (req, res) => {
  const user = await admin.getManagedUser(authId(req), parse(uuid, req.params.id));
  res.json({ bip: await getBip(await chartUserId(user.id)) });
});

/** The instructor helps identify the user's Basic Infertile Pattern. */
adminRouter.put('/users/:id/charting', async (req, res) => {
  const user = await admin.getManagedUser(authId(req), parse(uuid, req.params.id));
  const body = parse(z.object({ bip: bipSchema }), req.body);
  res.json({ bip: await setBip(await chartUserId(user.id), body.bip) });
});

adminRouter.get('/users/:id/feedback', async (req, res) => {
  const user = await admin.getManagedUser(authId(req), parse(uuid, req.params.id));
  res.json({ feedback: await feedback.listFeedback(await chartUserId(user.id)) });
});

adminRouter.post('/users/:id/feedback', async (req, res) => {
  const user = await admin.getManagedUser(authId(req), parse(uuid, req.params.id));
  const body = parse(z.object({ body: z.string().trim().min(1).max(2000), date: isoDate.nullish() }), req.body);
  res.status(201).json({ feedback: await feedback.createFeedback(authId(req), await chartUserId(user.id), body.body, body.date) });
});

adminRouter.delete('/feedback/:id', async (req, res) => {
  await feedback.deleteFeedback(authId(req), parse(uuid, req.params.id));
  res.status(204).end();
});
