import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app, createActiveUser, createAdmin, createSuperadmin, outbox } from './helpers.js';

const as = (token: string) => ({ Authorization: `Bearer ${token}` });


describe('roles: superadmin / admin (instructor) / user', () => {
  it('the administrator creates instructors and users and assigns instructors', async () => {
    const sa = await createSuperadmin();
    const created = await request(app).post('/api/admin/users').set(as(sa.token)).send({ email: 'inst@test.dev', firstName: 'Inés', role: 'ADMIN', password: 'Secret123' });
    expect(created.status).toBe(201);
    expect(created.body.user).toMatchObject({ role: 'ADMIN', adminId: null, status: 'ACTIVE' });
    // The instructor receives the instructor welcome, not the one for users (and never the password)
    expect(outbox.at(-1)).toMatchObject({ to: 'inst@test.dev', subject: 'Tu cuenta de instructor en Lifecycle está lista' });
    expect(outbox.at(-1)!.text).toContain('cuenta de instructor');
    expect(outbox.at(-1)!.text).not.toContain('registrar tu ciclo');
    expect(outbox.at(-1)!.text).not.toContain('Secret123');
    const instructorId = created.body.user.id as string;

    const user = await request(app)
      .post('/api/admin/users')
      .set(as(sa.token))
      .send({ email: 'alumna@test.dev', firstName: 'Ana', adminId: instructorId, password: 'Secret123' });
    expect(user.body.user).toMatchObject({ role: 'USER', adminId: instructorId });

    const instructors = await request(app).get('/api/admin/instructors').set(as(sa.token));
    expect(instructors.body.instructors.map((i: { id: string }) => i.id)).toContain(instructorId);

    const list = await request(app).get('/api/admin/users').set(as(sa.token));
    const row = list.body.users.find((u: { id: string }) => u.id === user.body.user.id);
    expect(row.instructor).toMatchObject({ id: instructorId, firstName: 'Inés' });
    expect(list.body.users.find((u: { id: string }) => u.id === instructorId).assignedUsers).toBe(1);

    const onlyAdmins = await request(app).get('/api/admin/users?role=ADMIN').set(as(sa.token));
    expect(onlyAdmins.body.users.every((u: { role: string }) => u.role === 'ADMIN')).toBe(true);

    // The instructor sees the user the superadmin assigned
    const login = await request(app).post('/api/auth/login').send({ email: 'inst@test.dev', password: 'Secret123' });
    const mine = await request(app).get('/api/admin/users').set(as(login.body.accessToken));
    expect(mine.body.users.map((u: { id: string }) => u.id)).toEqual([user.body.user.id]);
  });

  it('superadmin edits role, instructor and email, and deletes admins', async () => {
    const sa = await createSuperadmin();
    const instructor = await createAdmin();
    const user = await createActiveUser(instructor.token);

    const moved = await request(app).patch(`/api/admin/users/${user.id}`).set(as(sa.token)).send({ adminId: null, email: 'Renamed@Test.dev', lastName: 'Ruiz' });
    expect(moved.status).toBe(200);
    expect(moved.body.user).toMatchObject({ adminId: null, email: 'renamed@test.dev', lastName: 'Ruiz' });
    await request(app).post('/api/auth/login').send({ email: 'renamed@test.dev', password: 'User12345' }).expect(200);

    const promoted = await request(app).patch(`/api/admin/users/${user.id}`).set(as(sa.token)).send({ role: 'ADMIN' });
    expect(promoted.body.user.role).toBe('ADMIN');

    await request(app).delete(`/api/admin/users/${instructor.user.id}`).set(as(sa.token)).expect(204);
    await request(app).post('/api/auth/login').send({ email: instructor.email, password: 'Admin1234' }).expect(401);
  });

  it('demoting an instructor leaves their users unassigned', async () => {
    const sa = await createSuperadmin();
    const instructor = await createAdmin();
    const user = await createActiveUser(instructor.token);
    await request(app).patch(`/api/admin/users/${instructor.user.id}`).set(as(sa.token)).send({ role: 'USER' }).expect(200);
    const detail = await request(app).get(`/api/admin/users/${user.id}`).set(as(sa.token));
    expect(detail.body.user.adminId).toBeNull();
  });

  it('superadmin cannot manage itself or other superadmins', async () => {
    const sa = await createSuperadmin();
    const other = await createSuperadmin();
    await request(app).get(`/api/admin/users/${sa.user.id}`).set(as(sa.token)).expect(404);
    await request(app).delete(`/api/admin/users/${other.user.id}`).set(as(sa.token)).expect(404);
  });

  it('an admin only manages their own users and cannot create admins', async () => {
    const a = await createAdmin();
    const b = await createAdmin();
    const userOfB = await createActiveUser(b.token);

    const createAdminTry = await request(app).post('/api/admin/users').set(as(a.token)).send({ email: 'x@test.dev', firstName: 'X', role: 'ADMIN', password: 'Secret123' });
    expect(createAdminTry.status).toBe(403);
    const assignOther = await request(app).post('/api/admin/users').set(as(a.token)).send({ email: 'y@test.dev', firstName: 'Y', adminId: b.user.id, password: 'Secret123' });
    expect(assignOther.status).toBe(403);

    await request(app).get(`/api/admin/users/${userOfB.id}`).set(as(a.token)).expect(404);
    await request(app).patch(`/api/admin/users/${userOfB.id}`).set(as(a.token)).send({ firstName: 'Hack' }).expect(404);
    await request(app).delete(`/api/admin/users/${userOfB.id}`).set(as(a.token)).expect(404);
    await request(app).get(`/api/admin/users/${b.user.id}`).set(as(a.token)).expect(404);
    await request(app).get('/api/admin/instructors').set(as(a.token)).expect(403);

    // Admins can edit their own users but not their role/instructor
    const mine = await createActiveUser(a.token);
    await request(app).patch(`/api/admin/users/${mine.id}`).set(as(a.token)).send({ firstName: 'Lucía' }).expect(200);
    await request(app).patch(`/api/admin/users/${mine.id}`).set(as(a.token)).send({ role: 'ADMIN' }).expect(403);
  });

  it('changing the email keeps the password and rejects addresses in use', async () => {
    const a = await createAdmin();
    const created = await request(app).post('/api/admin/users').set(as(a.token)).send({ email: 'typo@test.dev', firstName: 'T', password: 'Secret123' });
    const res = await request(app).patch(`/api/admin/users/${created.body.user.id}`).set(as(a.token)).send({ email: 'fixed@test.dev' }).expect(200);
    expect(res.body.invitation).toBeUndefined();
    await request(app).post('/api/auth/login').send({ email: 'fixed@test.dev', password: 'Secret123' }).expect(200);
    await request(app).post('/api/admin/users').set(as(a.token)).send({ email: 'fixed@test.dev', firstName: 'Dup', password: 'Secret123' }).expect(409);
  });
});
