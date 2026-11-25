import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ResendMailer, setMailer } from '../src/lib/mailer.js';
import { app, createAdmin, outbox } from './helpers.js';

const restore = () => setMailer({ send: async (m) => void outbox.push(m) });

describe('email delivery', () => {
  afterEach(() => {
    restore();
    vi.unstubAllGlobals();
  });

  it('sends through the Resend HTTP API', async () => {
    const fetchMock = vi.fn(async () => new Response('{"id":"1"}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await new ResendMailer('re_test').send({ to: 'a@test.dev', subject: 'Hi', html: '<p>x</p>', text: 'x' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer re_test');
    expect(JSON.parse(String(init.body))).toMatchObject({ to: ['a@test.dev'], subject: 'Hi' });
  });

  it('reports Resend errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"message":"domain not verified"}', { status: 403 })));
    await expect(new ResendMailer('re_test').send({ to: 'a@test.dev', subject: 's', html: '', text: '' })).rejects.toThrow(/403/);
  });

  it('keeps the invitation and returns the link when the email fails', async () => {
    const admin = await createAdmin();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setMailer({ send: async () => Promise.reject(new Error('SMTP blocked')) });
    const res = await request(app)
      .post('/api/admin/users')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ email: 'nomail@test.dev', firstName: 'N' });
    expect(res.status).toBe(201);
    expect(res.body.emailSent).toBe(false);
    expect(res.body.invitationUrl).toMatch(/^http:\/\/app\.test\/invite\/[\w-]+$/);

    const token = res.body.invitationUrl.split('/').pop();
    await request(app).post(`/api/auth/invitations/${token}/accept`).send({ password: 'Secret123' }).expect(200);
  });

  it('does not expose the link when the email was sent', async () => {
    const admin = await createAdmin();
    const res = await request(app)
      .post('/api/admin/users')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ email: 'ok@test.dev', firstName: 'O' });
    expect(res.body).toMatchObject({ emailSent: true });
    expect(res.body.invitationUrl).toBeUndefined();
  });
});
