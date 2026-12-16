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

describe('Basic Infertile Pattern (PBI)', () => {
  it('is dry by default, is set by the instructor (not by the user) and changes the chart', async () => {
    const admin = await createAdmin();
    const user = await createActiveUser(admin.token);
    const auth = { Authorization: `Bearer ${user.token}` };
    expect((await request(app).get('/api/charting').set(auth)).body.bip).toEqual({ sensation: 'DRY', mucus: 'NONE' });

    await request(app).put('/api/observations/2026-04-01').set(auth).send({ bleeding: 'HEAVY' });
    await request(app).put('/api/observations/2026-04-02').set(auth).send({ sensation: 'MOIST', mucus: 'STICKY' });
    let cycles = await request(app).get('/api/cycles?today=2026-04-02').set(auth);
    expect(cycles.body.cycles[0].days[1]).toMatchObject({ rule: 'CHANGE', stamp: 'WHITE' });

    // The instructor sets a discharge BIP
    const set = await request(app)
      .put(`/api/admin/users/${user.id}/charting`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ bip: { sensation: 'MOIST', mucus: 'STICKY' } });
    expect(set.status).toBe(200);
    cycles = await request(app).get('/api/cycles?today=2026-04-02').set(auth);
    expect(cycles.body.bip).toEqual({ sensation: 'MOIST', mucus: 'STICKY' });
    expect(cycles.body.cycles[0].days[1]).toMatchObject({ rule: 'BIP_AVAILABLE', stamp: 'YELLOW' });

    // Only the instructor sets it: the user cannot change it
    await request(app).put('/api/charting').set(auth).send({ bip: { sensation: 'DRY', mucus: 'NONE' } }).expect(404);
    await request(app)
      .put(`/api/admin/users/${user.id}/charting`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ bip: { sensation: 'SOAKED', mucus: 'NONE' } })
      .expect(400);
  });
});

describe('chart symbols', () => {
  it('suggests the official symbol and keeps the one chosen by the woman', async () => {
    const admin = await createAdmin();
    const user = await createActiveUser(admin.token);
    const auth = { Authorization: `Bearer ${user.token}` };
    await request(app).put('/api/observations/2026-05-01').set(auth).send({ bleeding: 'HEAVY' });
    await request(app).put('/api/observations/2026-05-02').set(auth).send({ sensation: 'DRY' });
    const chosen = await request(app).put('/api/observations/2026-05-03').set(auth).send({ sensation: 'SLIPPERY', mucus: 'CLEAR_STRETCHY', symbol: 'PEAK' });
    expect(chosen.body.observation).toMatchObject({ symbol: 'PEAK', peak: true });
    await request(app).put('/api/observations/2026-05-04').set(auth).send({ sensation: 'MOIST', mucus: 'STICKY', symbol: 'PEAK_DRY_1' });

    const { body } = await request(app).get('/api/cycles?today=2026-05-04').set(auth);
    const days = body.cycles[0].days;
    expect(days.map((d: { symbol: string }) => d.symbol)).toEqual(['BLEEDING', 'DRY', 'PEAK', 'PEAK_DRY_1']);
    expect(days[3]).toMatchObject({ suggestedSymbol: 'PEAK_DISCHARGE_1', stamp: 'GREEN', peakCount: 1 });

    await request(app).put('/api/observations/2026-05-04').set(auth).send({ symbol: 'NOT_A_STAMP' }).expect(400);
  });
});

describe('own words', () => {
  it('stores what she felt and saw in her own words', async () => {
    const admin = await createAdmin();
    const user = await createActiveUser(admin.token);
    const auth = { Authorization: `Bearer ${user.token}` };
    const saved = await request(app)
      .put('/api/observations/2026-08-01')
      .set(auth)
      .send({ sensation: 'SLIPPERY', sensationText: '  muy resbaladiza, como lubricada ', mucus: 'CLEAR_STRETCHY', mucusText: 'como clara de huevo' });
    expect(saved.body.observation).toMatchObject({ sensationText: 'muy resbaladiza, como lubricada', mucusText: 'como clara de huevo' });
    const cycles = await request(app).get('/api/cycles?today=2026-08-01').set(auth);
    expect(cycles.body.cycles[0].days[0].observation.mucusText).toBe('como clara de huevo');
    const asAdmin = await request(app).get(`/api/admin/users/${user.id}/observations`).set('Authorization', `Bearer ${admin.token}`);
    expect(asAdmin.body.observations[0].sensationText).toBe('muy resbaladiza, como lubricada');
    await request(app).put('/api/observations/2026-08-01').set(auth).send({ sensationText: 'x'.repeat(201) }).expect(400);
  });
});

describe('menstruation and new cycles', () => {
  it('bleeding without a Peak keeps the cycle; marking it as a period starts a new one', async () => {
    const admin = await createAdmin();
    const user = await createActiveUser(admin.token);
    const auth = { Authorization: `Bearer ${user.token}` };
    const put = (date: string, body: object) => request(app).put(`/api/observations/${date}`).set(auth).send(body).expect(200);
    await put('2026-09-01', { bleeding: 'HEAVY' });
    await put('2026-09-02', { sensation: 'DRY' });
    await put('2026-09-03', { bleeding: 'MODERATE' });
    let { body } = await request(app).get('/api/cycles?today=2026-09-03').set(auth);
    expect(body.cycles).toHaveLength(1);
    expect(body.cycles[0].days[2]).toMatchObject({ rule: 'BLEEDING_CHANGE', fertility: 'POSSIBLY_FERTILE' });

    const marked = await put('2026-09-03', { bleeding: 'MODERATE', startsCycle: true });
    expect(marked.body.observation.startsCycle).toBe(true);
    ({ body } = await request(app).get('/api/cycles?today=2026-09-03').set(auth));
    expect(body.cycles).toHaveLength(2);
    expect(body.cycles[0]).toMatchObject({ startDate: '2026-09-03' });
  });
});
