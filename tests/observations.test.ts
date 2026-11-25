import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { addDays, todayIso } from '../src/domain/dates.js';
import { app, createActiveUser, createAdmin } from './helpers.js';

describe('observations & cycles', () => {
  it('upserts observations and builds the chart', async () => {
    const admin = await createAdmin();
    const user = await createActiveUser(admin.token);
    const auth = { Authorization: `Bearer ${user.token}` };

    const put = (date: string, body: object) => request(app).put(`/api/observations/${date}`).set(auth).send(body);
    expect((await put('2026-03-01', { bleeding: 'HEAVY', sensation: 'WET' })).status).toBe(200);
    await put('2026-03-02', { bleeding: 'MODERATE' });
    await put('2026-03-03', { sensation: 'DRY' });
    await put('2026-03-04', { sensation: 'SLIPPERY', mucus: 'CLEAR_STRETCHY', intercourse: true, notes: ' hello ' });
    const updated = await put('2026-03-05', { sensation: 'MOIST' });
    expect(updated.body.observation).toMatchObject({ date: '2026-03-05', sensation: 'MOIST', mucus: 'NONE' });

    const list = await request(app).get('/api/observations?from=2026-03-02&to=2026-03-04').set(auth);
    expect(list.body.observations.map((o: { date: string }) => o.date)).toEqual(['2026-03-02', '2026-03-03', '2026-03-04']);
    expect(list.body.observations[2].notes).toBe('hello');

    const cycles = await request(app).get('/api/cycles?today=2026-03-05').set(auth);
    expect(cycles.status).toBe(200);
    expect(cycles.body.cycles[0]).toMatchObject({ startDate: '2026-03-01', peakDate: '2026-03-04', length: 5 });

    await request(app).delete('/api/observations/2026-03-05').set(auth).expect(204);
    await request(app).delete('/api/observations/2026-03-05').set(auth).expect(404);
  });

  it('validates input', async () => {
    const admin = await createAdmin();
    const user = await createActiveUser(admin.token);
    const auth = { Authorization: `Bearer ${user.token}` };
    expect((await request(app).put('/api/observations/2026-02-30').set(auth).send({})).status).toBe(400);
    expect((await request(app).put('/api/observations/2026-03-01').set(auth).send({ sensation: 'X' })).status).toBe(400);
    const future = addDays(todayIso(), 5);
    const res = await request(app).put(`/api/observations/${future}`).set(auth).send({});
    expect(res.body.error.code).toBe('FUTURE_DATE');
  });

  it('requires authentication', async () => {
    expect((await request(app).get('/api/observations')).status).toBe(401);
    expect((await request(app).get('/api/cycles').set('Authorization', 'Bearer bad')).status).toBe(401);
  });
});
