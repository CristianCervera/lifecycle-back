import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { dueReminders, reminderToSend } from '../src/domain/appointments.js';
import { buildCalendar } from '../src/domain/ics.js';
import { setPushSender, type PushPayload, type PushTarget } from '../src/lib/push.js';
import { runAppointmentReminders } from '../src/modules/appointments/service.js';
import { app, createActiveUser, createAdmin } from './helpers.js';

const as = (token: string) => ({ Authorization: `Bearer ${token}` });
const pushes: { target: PushTarget; payload: PushPayload }[] = [];
const subscribe = (token: string, id: string) =>
  request(app).post('/api/push/subscriptions').set(as(token)).send({ endpoint: `https://push.example.com/${id}`, keys: { p256dh: 'p', auth: 'a' } });
const H = 3_600_000;

describe('appointment reminders (pure)', () => {
  // Appointment on Wed 2027-03-10 at 18:00 Madrid (17:00 UTC)
  const base = { status: 'SCHEDULED' as const, startsAt: new Date('2027-03-10T17:00:00Z'), timeZone: 'Europe/Madrid', reminded24hAt: null, remindedMorningAt: null, reminded1hAt: null };
  it('24 h before, at 8:00 local on the day and 1 h before', () => {
    expect(dueReminders(base, new Date('2027-03-09T16:59:00Z'))).toEqual([]);
    expect(dueReminders(base, new Date('2027-03-09T17:00:00Z'))).toEqual(['24h']);
    const at24 = { ...base, reminded24hAt: new Date() };
    expect(dueReminders(at24, new Date('2027-03-10T06:59:00Z'))).toEqual([]); // 07:59 Madrid
    expect(dueReminders(at24, new Date('2027-03-10T07:00:00Z'))).toEqual(['morning']); // 08:00 Madrid
    const atMorning = { ...at24, remindedMorningAt: new Date() };
    expect(dueReminders(atMorning, new Date('2027-03-10T15:59:00Z'))).toEqual([]);
    expect(dueReminders(atMorning, new Date('2027-03-10T16:00:00Z'))).toEqual(['1h']);
    expect(dueReminders(base, new Date('2027-03-10T17:00:00Z'))).toEqual([]); // started
  });
  it('sends only the latest when several are due; no morning reminder for appointments at or before 8:00', () => {
    expect(reminderToSend(dueReminders(base, new Date('2027-03-10T16:30:00Z')))).toBe('1h');
    const early = { ...base, startsAt: new Date('2027-03-10T07:00:00Z') }; // 08:00 Madrid
    expect(dueReminders({ ...early, reminded24hAt: new Date() }, new Date('2027-03-10T06:30:00Z'))).toEqual(['1h']);
  });
  it('writes a valid calendar', () => {
    const ics = buildCalendar('Cal', [
      { uid: 'x@lc', start: new Date('2027-03-10T17:00:00Z'), end: new Date('2027-03-10T18:00:00Z'), summary: 'Cita, con; Inés', description: 'línea 1\nlínea 2 '.repeat(10), updated: new Date('2027-01-01T00:00:00Z') },
    ]);
    expect(ics).toContain('DTSTART:20270310T170000Z');
    expect(ics).toContain('SUMMARY:Cita\\, con\; Inés');
    expect(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
  });
});

describe('appointments between instructor and user', () => {
  afterEach(() => {
    pushes.length = 0;
  });

  it('schedule, see on both sides, calendar feed, reminders, reschedule and cancel', async () => {
    setPushSender({ send: async (target, payload) => (pushes.push({ target, payload }), 'ok') });
    const instructor = await createAdmin();
    const user = await createActiveUser(instructor.token);
    await subscribe(user.token, `u-${user.id}`);
    await subscribe(instructor.token, `i-${instructor.user.id}`);

    const startsAt = new Date(Date.now() + 3 * 24 * H);
    startsAt.setUTCMinutes(0, 0, 0);
    const created = await request(app)
      .post(`/api/admin/users/${user.id}/appointments`)
      .set(as(instructor.token))
      .send({ startsAt: startsAt.toISOString(), durationMinutes: 60, timeZone: 'Europe/Madrid', location: 'Online' })
      .expect(201);
    const id = created.body.appointment.id;
    expect(created.body.appointment).toMatchObject({ location: 'Online', instructor: { id: instructor.user.id }, user: { id: user.id } });
    expect(pushes.find((p) => p.target.endpoint.includes(user.id))?.payload.body).toMatch(/ha agendado una cita contigo/);

    // Overlapping time is rejected; past times too
    const overlap = await request(app).post(`/api/admin/users/${user.id}/appointments`).set(as(instructor.token)).send({ startsAt: new Date(startsAt.getTime() + 30 * 60_000).toISOString() }).expect(409);
    expect(overlap.body.error.code).toBe('APPOINTMENT_OVERLAP');
    await request(app).post(`/api/admin/users/${user.id}/appointments`).set(as(instructor.token)).send({ startsAt: new Date(Date.now() - H).toISOString() }).expect(400);

    // User home and instructor agenda
    const mine = await request(app).get('/api/appointments').set(as(user.token)).expect(200);
    expect(mine.body.appointments[0]).toMatchObject({ id, startsAt: startsAt.toISOString() });
    const agenda = await request(app).get('/api/admin/appointments').set(as(instructor.token)).expect(200);
    expect(agenda.body.appointments.map((a: { id: string }) => a.id)).toEqual([id]);
    const other = await createAdmin();
    expect((await request(app).get('/api/admin/appointments').set(as(other.token))).body.appointments).toEqual([]);
    await request(app).patch(`/api/admin/appointments/${id}`).set(as(other.token)).send({ location: 'x' }).expect(404);

    // Calendar feed (subscription from the phone) and single event
    const feed = await request(app).get('/api/calendar/feed').set(as(instructor.token)).expect(200);
    const path = new URL(feed.body.url).pathname;
    const ics = await request(app).get(path).expect(200);
    expect(ics.headers['content-type']).toMatch(/text\/calendar/);
    expect(ics.text).toContain(`UID:${id}@lifecycle`);
    expect(ics.text).toContain('SUMMARY:Cita Billings con Lucía');
    const userIcs = await request(app).get(`/api/appointments/${id}/ics`).set(as(user.token)).expect(200);
    expect(userIcs.text).toContain('SUMMARY:Cita Billings con Ana Instructora');
    await request(app).get(`/api/appointments/${id}/ics`).set(as(other.token)).expect(404);
    const reset = await request(app).post('/api/calendar/feed/reset').set(as(instructor.token)).expect(200);
    await request(app).get(path).expect(404);
    await request(app).get(new URL(reset.body.url).pathname).expect(200);

    // Reminders: 24 h before, to both
    pushes.length = 0;
    expect((await runAppointmentReminders(new Date(startsAt.getTime() - 25 * H))).sent).toBe(0);
    expect((await runAppointmentReminders(new Date(startsAt.getTime() - 24 * H))).sent).toBe(2);
    expect(pushes.map((p) => p.payload.body)).toEqual([expect.stringMatching(/^Mañana tienes cita con Ana Instructora a las/), expect.stringMatching(/^Mañana tienes cita con Lucía a las/)]);
    expect((await runAppointmentReminders(new Date(startsAt.getTime() - 23 * H))).sent).toBe(0); // not twice
    pushes.length = 0;
    await runAppointmentReminders(new Date(startsAt.getTime() - H));
    expect(pushes.every((p) => /una hora/.test(p.payload.body))).toBe(true);
    expect(pushes).toHaveLength(2);

    // Reschedule resets reminders; cancel notifies and hides it
    const later = new Date(startsAt.getTime() + 2 * 24 * H);
    pushes.length = 0;
    await request(app).patch(`/api/admin/appointments/${id}`).set(as(instructor.token)).send({ startsAt: later.toISOString() }).expect(200);
    expect(pushes[0]?.payload.body).toMatch(/ha cambiado vuestra cita/);
    expect((await runAppointmentReminders(new Date(later.getTime() - 24 * H))).sent).toBe(2);
    await request(app).delete(`/api/admin/appointments/${id}`).set(as(instructor.token)).expect(204);
    expect(pushes.at(-1)?.payload.body).toMatch(/ha cancelado la cita/);
    expect((await request(app).get('/api/appointments').set(as(user.token))).body.appointments).toEqual([]);
    expect((await request(app).get(new URL(reset.body.url).pathname)).text).toContain('STATUS:CANCELLED');
  });

  it('a soon appointment does not fire the reminders that already passed', async () => {
    setPushSender({ send: async (target, payload) => (pushes.push({ target, payload }), 'ok') });
    const instructor = await createAdmin();
    const user = await createActiveUser(instructor.token);
    await subscribe(user.token, `soon-${user.id}`);
    const startsAt = new Date(Date.now() + 2 * H);
    await request(app).post(`/api/admin/users/${user.id}/appointments`).set(as(instructor.token)).send({ startsAt: startsAt.toISOString() }).expect(201);
    pushes.length = 0;
    await runAppointmentReminders(new Date());
    expect(pushes.filter((p) => p.target.endpoint.includes(user.id) && /Mañana|una hora/.test(p.payload.body))).toHaveLength(0);
    await runAppointmentReminders(new Date(startsAt.getTime() - H + 1000));
    // (an 8:00 reminder may still apply if this runs early in the morning)
    const bodies = pushes.filter((p) => p.target.endpoint.includes(user.id)).map((p) => p.payload.body);
    expect(bodies.at(-1)).toMatch(/una hora/);
    expect(bodies.some((b) => /^Mañana/.test(b))).toBe(false);
  });
});

describe('video call link', () => {
  it('can be set when scheduling or added later until the appointment ends', async () => {
    setPushSender({ send: async (target, payload) => (pushes.push({ target, payload }), 'ok') });
    const instructor = await createAdmin();
    const user = await createActiveUser(instructor.token);
    await subscribe(user.token, `meet-${user.id}`);
    const startsAt = new Date(Date.now() + 5 * 24 * H);
    const created = await request(app)
      .post(`/api/admin/users/${user.id}/appointments`)
      .set(as(instructor.token))
      .send({ startsAt: startsAt.toISOString() })
      .expect(201);
    expect(created.body.appointment.meetingUrl).toBeNull();
    const id = created.body.appointment.id;

    await request(app).patch(`/api/admin/appointments/${id}`).set(as(instructor.token)).send({ meetingUrl: 'javascript:alert(1)' }).expect(400);
    await request(app).patch(`/api/admin/appointments/${id}`).set(as(instructor.token)).send({ meetingUrl: 'http://meet.google.com/abc' }).expect(400);
    pushes.length = 0;
    const withLink = await request(app).patch(`/api/admin/appointments/${id}`).set(as(instructor.token)).send({ meetingUrl: 'https://meet.google.com/abc-defg-hij' }).expect(200);
    expect(withLink.body.appointment.meetingUrl).toBe('https://meet.google.com/abc-defg-hij');
    expect(pushes.find((p) => p.target.endpoint.includes(user.id))?.payload.body).toMatch(/enlace de la videollamada/);
    expect((await request(app).get('/api/appointments').set(as(user.token))).body.appointments[0].meetingUrl).toBe('https://meet.google.com/abc-defg-hij');
    const ics = await request(app).get(`/api/appointments/${id}/ics`).set(as(user.token));
    expect(ics.text).toContain('URL:https://meet.google.com/abc-defg-hij');

    // Removing it, and a link given when scheduling
    await request(app).patch(`/api/admin/appointments/${id}`).set(as(instructor.token)).send({ meetingUrl: '' }).expect(200);
    const second = await request(app)
      .post(`/api/admin/users/${user.id}/appointments`)
      .set(as(instructor.token))
      .send({ startsAt: new Date(startsAt.getTime() + 24 * H).toISOString(), meetingUrl: 'https://meet.google.com/xyz' })
      .expect(201);
    expect(second.body.appointment.meetingUrl).toBe('https://meet.google.com/xyz');
  });
});

describe('session notes of the instructor', () => {
  it('are written during or after the call and never reach the user', async () => {
    const instructor = await createAdmin();
    const user = await createActiveUser(instructor.token);
    const created = await request(app)
      .post(`/api/admin/users/${user.id}/appointments`)
      .set(as(instructor.token))
      .send({ startsAt: new Date(Date.now() + 10 * 60_000).toISOString() })
      .expect(201);
    const id = created.body.appointment.id;
    expect(created.body.appointment.staffNotes).toBeNull();

    const saved = await request(app).put(`/api/admin/appointments/${id}/notes`).set(as(instructor.token)).send({ body: '  Revisamos la cúspide.\nDudas con el flujo.  ' }).expect(200);
    expect(saved.body.appointment).toMatchObject({ staffNotes: 'Revisamos la cúspide.\nDudas con el flujo.' });
    expect(saved.body.appointment.staffNotesUpdatedAt).toBeTruthy();
    const one = await request(app).get(`/api/admin/appointments/${id}`).set(as(instructor.token)).expect(200);
    expect(one.body.appointment.staffNotes).toMatch(/cúspide/);
    const ofUser = await request(app).get(`/api/admin/users/${user.id}/appointments`).set(as(instructor.token));
    expect(ofUser.body.appointments[0].staffNotes).toMatch(/cúspide/);

    // The user never sees them, not even in the calendar files
    const mine = await request(app).get('/api/appointments').set(as(user.token));
    expect(mine.body.appointments[0]).not.toHaveProperty('staffNotes');
    expect(JSON.stringify(mine.body)).not.toMatch(/cúspide/);
    expect((await request(app).get(`/api/appointments/${id}/ics`).set(as(user.token))).text).not.toMatch(/cúspide/);
    const feed = await request(app).get('/api/calendar/feed').set(as(instructor.token));
    expect((await request(app).get(new URL(feed.body.url).pathname)).text).not.toMatch(/cúspide/);
    await request(app).put(`/api/admin/appointments/${id}/notes`).set(as(user.token)).send({ body: 'x' }).expect(403);
    const other = await createAdmin();
    await request(app).get(`/api/admin/appointments/${id}`).set(as(other.token)).expect(404);
    await request(app).put(`/api/admin/appointments/${id}/notes`).set(as(other.token)).send({ body: 'x' }).expect(404);
  });
});
