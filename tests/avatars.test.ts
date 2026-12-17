import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { imageType } from '../src/modules/avatars/service.js';
import { app, createActiveUser, createAdmin } from './helpers.js';

const as = (token: string) => ({ Authorization: `Bearer ${token}` });
// Smallest valid-looking files for each format (only the signature is checked)
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 2)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(32, 3)]);

const binary = (path: string) =>
  request(app)
    .get(path)
    .buffer(true)
    .parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });

describe('profile photo', () => {
  it('detects formats by their signature', () => {
    expect(imageType(PNG)).toBe('image/png');
    expect(imageType(JPEG)).toBe('image/jpeg');
    expect(imageType(WEBP)).toBe('image/webp');
    expect(imageType(Buffer.from('<svg onload=alert(1)>'))).toBeNull();
  });

  it('uploads, serves, replaces and removes the photo', async () => {
    const admin = await createAdmin();
    const user = await createActiveUser(admin.token);
    expect((await request(app).get('/api/auth/me').set(as(user.token))).body.user.avatarPath).toBeNull();

    const up = await request(app).put('/api/auth/me/avatar').set(as(user.token)).set('Content-Type', 'image/png').send(PNG).expect(200);
    const path: string = up.body.user.avatarPath;
    expect(path).toMatch(/^\/avatars\/[\w-]{20,}$/);
    expect((await request(app).get('/api/auth/me').set(as(user.token))).body.user.avatarPath).toBe(path);

    // Served without a session (it is used in <img>), only by its secret URL
    const img = await binary(`/api${path}`).expect(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.headers['cache-control']).toContain('immutable');
    expect(Buffer.compare(img.body as Buffer, PNG)).toBe(0);

    // The instructor sees it in the user's data
    expect((await request(app).get(`/api/admin/users/${user.id}`).set(as(admin.token))).body.user.avatarPath).toBe(path);

    // A new photo gets a new URL and the old one stops working
    const again = await request(app).put('/api/auth/me/avatar').set(as(user.token)).set('Content-Type', 'image/jpeg').send(JPEG).expect(200);
    expect(again.body.user.avatarPath).not.toBe(path);
    await request(app).get(`/api${path}`).expect(404);
    expect((await binary(`/api${again.body.user.avatarPath}`).expect(200)).headers['content-type']).toBe('image/jpeg');

    const removed = await request(app).delete('/api/auth/me/avatar').set(as(user.token)).expect(200);
    expect(removed.body.user.avatarPath).toBeNull();
    await request(app).get(`/api${again.body.user.avatarPath}`).expect(404);
  });

  it('rejects files that are not images, too big, or without a session', async () => {
    const admin = await createAdmin();
    const user = await createActiveUser(admin.token);
    const put = (body: Buffer, type = 'image/png') => request(app).put('/api/auth/me/avatar').set(as(user.token)).set('Content-Type', type).send(body);
    expect((await put(Buffer.from('<svg/>'))).body.error.code).toBe('NOT_AN_IMAGE');
    expect((await put(Buffer.alloc(0))).body.error.code).toBe('NOT_AN_IMAGE');
    expect((await put(Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]))).body.error.code).toBe('IMAGE_TOO_LARGE');
    await request(app).put('/api/auth/me/avatar').set('Content-Type', 'image/png').send(PNG).expect(401);
    await request(app).get('/api/avatars/not-a-real-token-at-all-xx').expect(404);
    await request(app).get('/api/avatars/x').expect(404);
  });
});
