import { Router } from 'express';
import { forbidden } from '../../lib/errors.js';
import { z } from 'zod';
import { authId, requireAuth, requireRole } from '../../middleware/auth.js';
import { parse } from '../../middleware/validate.js';
import { findUserById } from '../auth/service.js';
import { chartUserId, partnerOf } from '../couples/service.js';
import * as chat from '../chat/service.js';
import { messageSchema } from '../chat/routes.js';
import * as consent from '../consent/service.js';
import { sendPdf } from '../consent/routes.js';
import * as notes from '../notes/service.js';
import * as appointments from '../appointments/service.js';
import { appointmentSchema } from '../appointments/routes.js';
import * as observations from '../observations/service.js';
import { bipSchema, cyclesQuerySchema, rangeSchema } from '../observations/routes.js';
import { getBip, setBip } from '../observations/charting.js';
import { chartPdf, exportQuerySchema } from '../observations/export.js';
import { email, isoDate, locale, name, password, uuid } from '../schemas.js';
import { avatarPath, toPublicUser } from '../users.js';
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
      password,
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
    instructor: instructor ? { id: instructor.id, firstName: instructor.firstName, lastName: instructor.lastName, avatarPath: avatarPath(instructor) } : null,
    linkedAccount: await partnerOf(user.id),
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
      password: password.optional(),
    }),
    req.body,
  );
  res.json(await admin.updateUser(authId(req), parse(uuid, req.params.id), body));
});

adminRouter.delete('/users/:id', async (req, res) => {
  await admin.deleteUser(authId(req), parse(uuid, req.params.id));
  res.status(204).end();
});

adminRouter.get('/users/:id/observations', async (req, res) => {
  const user = await admin.getManagedUser(authId(req), parse(uuid, req.params.id));
  const owner = await chartUserId(user.id);
  await consent.assertConsent(owner);
  res.json({ observations: await observations.listObservations(owner, parse(rangeSchema, req.query)) });
});

adminRouter.get('/users/:id/cycles', async (req, res) => {
  const user = await admin.getManagedUser(authId(req), parse(uuid, req.params.id));
  const q = parse(cyclesQuerySchema, req.query);
  const owner = await chartUserId(user.id);
  await consent.assertConsent(owner);
  res.json(await observations.getCycles(owner, q.today, q.limit));
});

adminRouter.get('/users/:id/cycles/pdf', async (req, res) => {
  const user = await admin.getManagedUser(authId(req), parse(uuid, req.params.id));
  const q = parse(exportQuerySchema, req.query);
  const owner = await chartUserId(user.id);
  await consent.assertConsent(owner);
  const me = await findUserById(authId(req));
  const out = await chartPdf(owner, q, me?.locale ?? 'es');
  sendPdf(res, out.pdf, out.filename, false);
});

adminRouter.get('/users/:id/charting', async (req, res) => {
  const user = await admin.getManagedUser(authId(req), parse(uuid, req.params.id));
  const owner = await chartUserId(user.id);
  await consent.assertConsent(owner);
  res.json({ bip: await getBip(owner) });
});

/** The instructor helps identify the user's Basic Infertile Pattern. */
adminRouter.put('/users/:id/charting', async (req, res) => {
  const user = await admin.getManagedUser(authId(req), parse(uuid, req.params.id));
  const body = parse(z.object({ bip: bipSchema }), req.body);
  const owner = await chartUserId(user.id);
  await consent.assertConsent(owner);
  res.json({ bip: await setBip(owner, body.bip) });
});

/** An instructor adds an already registered account (and its linked one) to their tutoring. */
adminRouter.post('/users/claim', async (req, res) => {
  const body = parse(z.object({ email }), req.body);
  res.json({ user: toPublicUser(await admin.claimUser(authId(req), body.email)) });
});

// ---------- Appointments ----------

const rangeQuery = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
});

adminRouter.get('/appointments', async (req, res) => {
  const q = parse(rangeQuery, req.query);
  const from = q.from ? new Date(q.from) : new Date(Date.now() - 12 * 3_600_000);
  const to = q.to ? new Date(q.to) : new Date(from.getTime() + 366 * 86_400_000);
  res.json({ appointments: await appointments.listForStaff(await admin.getActor(authId(req)), { from, to }) });
});

adminRouter.get('/users/:id/appointments', async (req, res) => {
  const user = await admin.getManagedUser(authId(req), parse(uuid, req.params.id));
  res.json({ appointments: await appointments.listOfUser(user.id) });
});

adminRouter.post('/users/:id/appointments', async (req, res) => {
  const user = await admin.getManagedUser(authId(req), parse(uuid, req.params.id));
  if (user.role !== 'USER' || user.status !== 'ACTIVE') throw forbidden('USER_NOT_AVAILABLE');
  const body = parse(appointmentSchema, req.body);
  res.status(201).json({ appointment: await appointments.createAppointment(await admin.getActor(authId(req)), user, body) });
});

/** The appointment, if the actor supervises its user. */
async function managedAppointment(actorId: string, id: string) {
  const a = await appointments.findAppointment(id);
  await admin.getManagedUser(actorId, a.userId);
  return a;
}

adminRouter.patch('/appointments/:id', async (req, res) => {
  const a = await managedAppointment(authId(req), parse(uuid, req.params.id));
  const body = parse(appointmentSchema.partial(), req.body);
  res.json({ appointment: await appointments.updateAppointment(a, body) });
});

adminRouter.get('/appointments/:id', async (req, res) => {
  const a = await managedAppointment(authId(req), parse(uuid, req.params.id));
  res.json({ appointment: await appointments.presentForStaff(a) });
});

/** Private notes of the session (only staff ever sees them). */
adminRouter.put('/appointments/:id/notes', async (req, res) => {
  const a = await managedAppointment(authId(req), parse(uuid, req.params.id));
  const body = parse(z.object({ body: z.string().max(20_000) }), req.body);
  res.json({ appointment: await appointments.saveStaffNotes(a, body.body) });
});

adminRouter.delete('/appointments/:id', async (req, res) => {
  const a = await managedAppointment(authId(req), parse(uuid, req.params.id));
  await appointments.cancelAppointment(a);
  res.status(204).end();
});

/** Instructor's private notes about the days of the chart (not visible to the user). */
const noteSchema = z.object({ body: z.string().max(2000) });

adminRouter.get('/users/:id/notes', async (req, res) => {
  const user = await admin.getManagedUser(authId(req), parse(uuid, req.params.id));
  const owner = await chartUserId(user.id);
  await consent.assertConsent(owner);
  const q = parse(z.object({ from: isoDate.optional(), to: isoDate.optional() }), req.query);
  res.json({ notes: await notes.listNotes(owner, q) });
});

adminRouter.put('/users/:id/notes/:date', async (req, res) => {
  const user = await admin.getManagedUser(authId(req), parse(uuid, req.params.id));
  const owner = await chartUserId(user.id);
  await consent.assertConsent(owner);
  const date = parse(isoDate, req.params.date);
  const body = parse(noteSchema, req.body);
  res.json({ note: await notes.saveNote(owner, date, body.body, authId(req)) });
});

/** Consent signed by the user for their instructor (with the history of previous ones). */
adminRouter.get('/users/:id/consent', async (req, res) => {
  const user = await admin.getManagedUser(authId(req), parse(uuid, req.params.id));
  res.json({ ...(await consent.consentState(user.id)), history: await consent.history(user.id) });
});

adminRouter.get('/users/:id/consent/:consentId/pdf', async (req, res) => {
  const user = await admin.getManagedUser(authId(req), parse(uuid, req.params.id));
  const row = await consent.signedFile(user.id, parse(uuid, req.params.consentId));
  sendPdf(res, row.signedPdf!, `consentimiento-firmado-${row.code}.pdf`);
});

/** Chat with a user (their instructor, or a superadmin). */
adminRouter.get('/users/:id/chat', async (req, res) => {
  const user = await admin.getManagedUser(authId(req), parse(uuid, req.params.id));
  res.json({ messages: await chat.listMessages(await chat.conversationOf(user.id), authId(req)) });
});

adminRouter.post('/users/:id/chat', async (req, res) => {
  const user = await admin.getManagedUser(authId(req), parse(uuid, req.params.id));
  const body = parse(messageSchema, req.body);
  const me = await findUserById(authId(req));
  res.status(201).json({ message: await chat.sendMessage(await chat.conversationOf(user.id), me!, body.body, body.date ?? null) });
});

adminRouter.post('/users/:id/chat/read', async (req, res) => {
  const user = await admin.getManagedUser(authId(req), parse(uuid, req.params.id));
  const me = await findUserById(authId(req));
  await chat.markRead(await chat.conversationOf(user.id), me!);
  res.status(204).end();
});

adminRouter.delete('/chat/:messageId', async (req, res) => {
  await chat.deleteMessage(parse(uuid, req.params.messageId), authId(req));
  res.status(204).end();
});

/** Inbox: every conversation of the staff member with its last message. */
adminRouter.get('/chat/conversations', async (req, res) => {
  res.json({ conversations: await admin.listConversations(authId(req)) });
});

adminRouter.get('/chat/unread', async (req, res) => {
  const me = await findUserById(authId(req));
  chat.assertStaff(me);
  res.json({ total: await chat.unreadForStaff(me) });
});
