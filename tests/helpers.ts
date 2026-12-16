import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/client.js';
import { eq } from 'drizzle-orm';
import { consents, users } from '../src/db/schema.js';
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

/** Staff creates a user with an initial password and the user signs in. */
export async function createActiveUser(adminToken: string, password = 'User12345', { consent = true } = {}) {
  const email = `user${++seq}@test.dev`;
  const created = await request(app)
    .post('/api/admin/users')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ email, firstName: 'Lucía', locale: 'es', password });
  if (created.status !== 201) throw new Error(`createActiveUser: ${created.status} ${JSON.stringify(created.body)}`);
  const login = await request(app).post('/api/auth/login').send({ email, password });
  if (consent) await grantConsent(created.body.user.id);
  return { email, id: created.body.user.id as string, token: login.body.accessToken as string };
}

/** Stores a signed consent of the user for their current instructor (skips the certificate flow). */
export async function grantConsent(userId: string) {
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user?.adminId) return;
  await db.insert(consents).values({
    userId,
    instructorId: user.adminId,
    code: `LC-T${++seq}-${Math.random().toString(36).slice(2, 8)}`.toUpperCase(),
    status: 'SIGNED',
    locale: 'es',
    originalPdf: Buffer.from('%PDF-test'),
    originalSha256: 'test',
    signedPdf: Buffer.from('%PDF-test'),
    signedAt: new Date(),
    uploadedAt: new Date(),
  });
}
