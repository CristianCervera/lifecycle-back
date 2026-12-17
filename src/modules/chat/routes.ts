import { avatarPath } from '../users.js';
import { Router } from 'express';
import { z } from 'zod';
import { notFound } from '../../lib/errors.js';
import { authId, requireAuth } from '../../middleware/auth.js';
import { parse } from '../../middleware/validate.js';
import { findUserById } from '../auth/service.js';
import { isoDate, uuid } from '../schemas.js';
import * as chat from './service.js';

export const messageSchema = z.object({ body: z.string().trim().min(1).max(2000), date: isoDate.nullish() });

/** The user's conversation with their instructor. */
export const chatRouter = Router();
chatRouter.use(requireAuth);

chatRouter.get('/', async (req, res) => {
  const me = await findUserById(authId(req));
  if (!me) throw notFound();
  const conversation = await chat.conversationOf(me.id);
  const owner = conversation === me.id ? me : await findUserById(conversation);
  const instructor = owner ? await chat.instructorOf(owner) : null;
  res.json({
    instructor: instructor ? { id: instructor.id, firstName: instructor.firstName, lastName: instructor.lastName, avatarPath: avatarPath(instructor) } : null,
    messages: await chat.listMessages(conversation, me.id),
  });
});

chatRouter.get('/unread', async (req, res) => {
  res.json({ total: await chat.unreadForUser(authId(req)) });
});

chatRouter.post('/', async (req, res) => {
  const me = await findUserById(authId(req));
  if (!me || me.role !== 'USER') throw notFound();
  const conversation = await chat.conversationOf(me.id);
  const owner = conversation === me.id ? me : await findUserById(conversation);
  if (!owner || !(await chat.instructorOf(owner))) throw notFound('NO_INSTRUCTOR');
  const body = parse(messageSchema, req.body);
  res.status(201).json({ message: await chat.sendMessage(conversation, me, body.body, body.date ?? null) });
});

chatRouter.post('/read', async (req, res) => {
  const me = await findUserById(authId(req));
  if (!me) throw notFound();
  await chat.markRead(await chat.conversationOf(me.id), me);
  res.status(204).end();
});

chatRouter.delete('/messages/:id', async (req, res) => {
  await chat.deleteMessage(parse(uuid, req.params.id), authId(req));
  res.status(204).end();
});
