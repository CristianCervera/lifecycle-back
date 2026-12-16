import { PDFDocument } from 'pdf-lib';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { monthsOf } from '../src/modules/observations/export.js';
import { app, createActiveUser, createAdmin } from './helpers.js';

const as = (token: string) => ({ Authorization: `Bearer ${token}` });

const getPdf = (path: string, token: string) =>
  request(app)
    .get(path)
    .set(as(token))
    .buffer(true)
    .parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });

async function seed(token: string) {
  const days: [string, object][] = [
    ['2026-10-28', { bleeding: 'HEAVY', startsCycle: true }],
    ['2026-10-29', { bleeding: 'MODERATE' }],
    ['2026-10-30', { bleeding: 'SPOTTING' }],
    ['2026-11-02', { sensation: 'DRY', mucus: 'NONE' }],
    ['2026-11-08', { sensation: 'WET', mucus: 'CLEAR_STRETCHY', sensationText: 'Muy mojada, sensación de lubricación 💧', intercourse: true }],
    ['2026-11-09', { sensation: 'SLIPPERY', mucus: 'CLEAR_STRETCHY', peak: true }],
    ['2026-11-10', { sensation: 'DRY', mucus: 'NONE' }],
    ['2026-11-25', { bleeding: 'HEAVY', startsCycle: true }],
    ['2026-12-01', { sensation: 'MOIST', mucus: 'STICKY', mucusText: 'Pegajoso, blanquecino y algo grumoso a media mañana' }],
  ];
  for (const [date, body] of days) await request(app).put(`/api/observations/${date}`).set(as(token)).send(body).expect(200);
}

describe('chart PDF export', () => {
  it('computes the months of the range', () => {
    expect(monthsOf({ from: '2026-11', to: '2027-02' }, null)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
    expect(monthsOf({}, '2026-11-25', '2026-12-16')).toEqual(['2026-11', '2026-12']);
    expect(monthsOf({}, null, '2026-12-16')).toEqual(['2026-12']);
    expect(monthsOf({ to: '2026-05' }, null, '2026-12-16')).toEqual(['2026-05']);
    expect(() => monthsOf({ from: '2026-12', to: '2026-01' }, null)).toThrow('INVALID_RANGE');
    expect(() => monthsOf({ from: '2024-01', to: '2026-12' }, null)).toThrow('RANGE_TOO_LONG');
  });

  it('the user downloads the chart with one page per month', async () => {
    const instructor = await createAdmin();
    const user = await createActiveUser(instructor.token);
    await seed(user.token);

    const res = await getPdf('/api/cycles/pdf?from=2026-10&to=2026-12', user.token).expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toContain('grafica-2026-10_2026-12.pdf');
    const doc = await PDFDocument.load(res.body as Buffer);
    expect(doc.getPageCount()).toBe(3);
    const { width, height } = doc.getPage(0).getSize();
    expect(width).toBeGreaterThan(height); // landscape

    // A single month and bad ranges
    expect((await PDFDocument.load((await getPdf('/api/cycles/pdf?from=2026-11&to=2026-11', user.token)).body)).getPageCount()).toBe(1);
    await request(app).get('/api/cycles/pdf?from=2026-12&to=2026-10').set(as(user.token)).expect(400);
    await request(app).get('/api/cycles/pdf?from=2020-01&to=2026-12').set(as(user.token)).expect(400);
    await request(app).get('/api/cycles/pdf?from=2026-13').set(as(user.token)).expect(400);
    await request(app).get('/api/cycles/pdf').expect(401);
  });

  it('the instructor exports the chart of their user only with consent', async () => {
    const instructor = await createAdmin();
    const user = await createActiveUser(instructor.token);
    await seed(user.token);
    const res = await getPdf(`/api/admin/users/${user.id}/cycles/pdf?from=2026-11&to=2026-12`, instructor.token).expect(200);
    expect((await PDFDocument.load(res.body)).getPageCount()).toBe(2);

    const other = await createAdmin();
    await request(app).get(`/api/admin/users/${user.id}/cycles/pdf`).set(as(other.token)).expect(404);

    const unsigned = await createActiveUser(instructor.token, undefined, { consent: false });
    const denied = await request(app).get(`/api/admin/users/${unsigned.id}/cycles/pdf`).set(as(instructor.token)).expect(403);
    expect(denied.body.error.code).toBe('CONSENT_REQUIRED');
  });
});
