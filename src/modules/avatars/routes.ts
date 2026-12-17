import express, { Router } from 'express';
import { authId, requireAuth } from '../../middleware/auth.js';
import { MAX_AVATAR_BYTES, avatarByToken, removeAvatar, setAvatar } from './service.js';

/** /api/auth/me/avatar — the signed-in person's own photo. */
export const myAvatarRouter = Router();
myAvatarRouter.use(requireAuth);

myAvatarRouter.put(
  '/',
  express.raw({ type: ['image/jpeg', 'image/png', 'image/webp', 'application/octet-stream'], limit: MAX_AVATAR_BYTES + 1024 }),
  async (req, res) => {
    const file = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    res.json({ user: await setAvatar(authId(req), file) });
  },
);

myAvatarRouter.delete('/', async (req, res) => {
  res.json({ user: await removeAvatar(authId(req)) });
});

/** /api/avatars/:token — public but unguessable (used directly in <img>). */
export const avatarsRouter = Router();
avatarsRouter.get('/:token', async (req, res) => {
  const token = String(req.params.token);
  if (!/^[\w-]{20,64}$/.test(token)) {
    res.status(404).end();
    return;
  }
  const photo = await avatarByToken(token);
  res.setHeader('Content-Type', photo.mimeType);
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'");
  res.send(photo.data);
});
