import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/client.js';
import { users } from '../src/db/schema.js';
import { hashPassword } from '../src/lib/security.js';
import { setMailer, type MailMessage } from '../src/lib/mailer.js';

export const app = createApp();
export const outbox: MailMessage[] = [];
setMailer({ send: async (m) => void outbox.push(m) });

let seq = 0;
export const createSuperadmin = (password = 'Admin1234') => createAdmin(password, 'SUPERADMIN');

export async function createAdmin(password = 'Admin1234', role: 'ADMIN' | 'SUPERADMIN' = 'ADMIN') {
  const email = `${role.toLowerCase()}${++seq}@test.dev`;
  await db.insert(users).values({
    email,
    passwordHash: await hashPassword(password),
    firstName: 'Ana',
    lastName: 'Instructora',
    role,
    status: 'ACTIVE',
  });
  const res = await request(app).post('/api/auth/login').send({ email, password });
  return { email, token: res.body.accessToken as string, user: res.body.user };
}

/** Extracts the token from the last email link `.../<path>/<token>`. */
export function lastLinkToken(path: string) {
  const mail = outbox.at(-1);
  const match = mail?.text.match(new RegExp(`/${path}/([A-Za-z0-9_-]+)`));
  if (!match) throw new Error('No link found in last email');
  return match[1]!;
}

/** Admin invites a user and the user completes registration. */
export async function createActiveUser(adminToken: string, password = 'User12345') {
  const email = `user${++seq}@test.dev`;
  const invite = await request(app)
    .post('/api/admin/users')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ email, firstName: 'Lucía', locale: 'es' });
  const token = lastLinkToken('invite');
  const accept = await request(app).post(`/api/auth/invitations/${token}/accept`).send({ password });
  return { email, id: invite.body.user.id as string, token: accept.body.accessToken as string };
}
