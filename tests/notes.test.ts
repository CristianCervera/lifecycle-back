import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app, createActiveUser, createAdmin } from './helpers.js';

const as = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('instructor notes per day', () => {
  it('the instructor writes, edits and clears the note of a day; nobody else can', async () => {
    const instructor = await createAdmin();
    const user = await createActiveUser(instructor.token);
    const base = `/api/admin/users/${user.id}/notes`;

    const saved = await request(app).put(`${base}/2026-12-01`).set(as(instructor.token)).send({ body: '  Revisar el cambio de sensación  ' }).expect(200);
    expect(saved.body.note).toMatchObject({ date: '2026-12-01', body: 'Revisar el cambio de sensación', author: { id: instructor.user.id } });
    await request(app).put(`${base}/2026-12-03`).set(as(instructor.token)).send({ body: 'Posible cúspide' }).expect(200);
    await request(app).put(`${base}/2026-12-01`).set(as(instructor.token)).send({ body: 'Editada' }).expect(200);

    const all = await request(app).get(base).set(as(instructor.token)).expect(200);
    expect(all.body.notes.map((n: { date: string; body: string }) => [n.date, n.body])).toEqual([
      ['2026-12-01', 'Editada'],
      ['2026-12-03', 'Posible cúspide'],
    ]);
    expect((await request(app).get(`${base}?from=2026-12-02`).set(as(instructor.token))).body.notes).toHaveLength(1);

    // Empty text deletes the note
    expect((await request(app).put(`${base}/2026-12-03`).set(as(instructor.token)).send({ body: ' ' })).body.note).toBeNull();
    expect((await request(app).get(base).set(as(instructor.token))).body.notes).toHaveLength(1);

    // Private to staff: the user and other instructors cannot read them
    await request(app).get(base).set(as(user.token)).expect(403);
    const other = await createAdmin();
    await request(app).get(base).set(as(other.token)).expect(404);
    await request(app).put(`${base}/2026-13-01`).set(as(instructor.token)).send({ body: 'x' }).expect(400);
  });

  it('requires the user consent', async () => {
    const instructor = await createAdmin();
    const user = await createActiveUser(instructor.token, undefined, { consent: false });
    const res = await request(app).get(`/api/admin/users/${user.id}/notes`).set(as(instructor.token)).expect(403);
    expect(res.body.error.code).toBe('CONSENT_REQUIRED');
  });
});
