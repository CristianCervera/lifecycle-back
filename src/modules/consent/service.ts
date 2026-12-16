import { createHash, randomInt } from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { db } from '../../db/client.js';
import { consents, type Consent, type User } from '../../db/schema.js';
import { buildConsentPdf } from '../../lib/consentPdf.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { verifyPdfSignatures } from '../../lib/pdfSignature.js';
import { findUserById } from '../auth/service.js';

/*
 * At the start of the user–instructor relationship the user signs, with a digital
 * certificate, a consent for that instructor. Until then the instructor cannot see
 * the user's chart. A new instructor requires a new consent.
 */

export const MAX_PDF_BYTES = 8 * 1024 * 1024;
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => `LC-${Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')}-${Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')}`;
const fullName = (u: Pick<User, 'firstName' | 'lastName'>) => `${u.firstName} ${u.lastName}`.trim();

export function summary(c: Consent, instructor?: Pick<User, 'id' | 'firstName' | 'lastName'> | null) {
  return {
    id: c.id,
    code: c.code,
    status: c.status,
    signerName: c.signerName,
    signerSerial: c.signerSerial,
    signerIssuer: c.signerIssuer,
    certValidFrom: c.certValidFrom,
    certValidTo: c.certValidTo,
    signedAt: c.signedAt,
    uploadedAt: c.uploadedAt,
    originalIntact: c.originalIntact,
    instructor: instructor ? { id: instructor.id, firstName: instructor.firstName, lastName: instructor.lastName } : null,
  };
}

async function signedFor(userId: string, instructorId: string) {
  const [row] = await db
    .select()
    .from(consents)
    .where(and(eq(consents.userId, userId), eq(consents.instructorId, instructorId), eq(consents.status, 'SIGNED')))
    .orderBy(desc(consents.uploadedAt))
    .limit(1);
  return row;
}

/** Whether the user has to sign a consent for their current instructor, and the current one. */
export async function consentState(userId: string) {
  const user = await findUserById(userId);
  if (!user || user.role !== 'USER' || !user.adminId) return { required: false, instructor: null, current: null };
  const instructor = await findUserById(user.adminId);
  if (!instructor) return { required: false, instructor: null, current: null };
  const current = await signedFor(user.id, instructor.id);
  return { required: !current, instructor: summaryPerson(instructor), current: current ? summary(current, instructor) : null };
}
const summaryPerson = (u: User) => ({ id: u.id, firstName: u.firstName, lastName: u.lastName });

/** Staff can only see a chart once its owner has consented (or if no consent applies). */
export async function assertConsent(chartOwnerId: string) {
  const state = await consentState(chartOwnerId);
  if (state.required) throw forbidden('CONSENT_REQUIRED');
}

/** For the instructor's list: which of these users still have to sign. */
export async function pendingConsents(users: Pick<User, 'id' | 'role' | 'adminId'>[]): Promise<Set<string>> {
  const candidates = users.filter((u) => u.role === 'USER' && u.adminId);
  if (candidates.length === 0) return new Set();
  const signed = await db
    .select({ userId: consents.userId, instructorId: consents.instructorId })
    .from(consents)
    .where(and(inArray(consents.userId, candidates.map((u) => u.id)), eq(consents.status, 'SIGNED')));
  const ok = new Set(signed.map((s) => `${s.userId}:${s.instructorId}`));
  return new Set(candidates.filter((u) => !ok.has(`${u.id}:${u.adminId}`)).map((u) => u.id));
}

/** The document to sign (issued once per user and instructor; downloaded again if needed). */
export async function documentToSign(userId: string) {
  const user = await findUserById(userId);
  if (!user?.adminId) throw notFound('NO_INSTRUCTOR');
  const instructor = await findUserById(user.adminId);
  if (!instructor) throw notFound('NO_INSTRUCTOR');
  const [pending] = await db
    .select()
    .from(consents)
    .where(and(eq(consents.userId, user.id), eq(consents.instructorId, instructor.id), eq(consents.status, 'PENDING')))
    .orderBy(desc(consents.createdAt))
    .limit(1);
  if (pending) return pending;

  const code = newCode();
  const pdf = Buffer.from(
    await buildConsentPdf({
      locale: user.locale,
      code,
      issuedAt: new Date(),
      user: { name: fullName(user), email: user.email },
      instructor: { name: fullName(instructor), email: instructor.email },
      organization: env.CONSENT_ORGANIZATION,
    }),
  );
  const [row] = await db
    .insert(consents)
    .values({ userId: user.id, instructorId: instructor.id, code, locale: user.locale, originalPdf: pdf, originalSha256: sha256(pdf) })
    .returning();
  return row!;
}

/** The code is in the document metadata, as plain text or as a UTF-16 hex string. */
function containsCode(raw: string, code: string) {
  const utf16 = Array.from(code, (ch) => ch.charCodeAt(0).toString(16).padStart(4, '0')).join('');
  return raw.includes(code) || new RegExp(utf16, 'i').test(raw);
}

/** Verifies and stores the document signed by the user with their certificate. */
export async function uploadSigned(userId: string, file: Buffer) {
  if (file.length === 0 || file.subarray(0, 5).toString('latin1') !== '%PDF-') throw badRequest('NOT_A_PDF');
  if (file.length > MAX_PDF_BYTES) throw badRequest('FILE_TOO_LARGE');
  const user = await findUserById(userId);
  if (!user?.adminId) throw notFound('NO_INSTRUCTOR');
  if (await signedFor(user.id, user.adminId)) throw conflict('ALREADY_SIGNED');

  // The signed file must be the document we issued (its code is in the file)
  const raw = file.toString('latin1');
  const issued = await db
    .select()
    .from(consents)
    .where(and(eq(consents.userId, user.id), eq(consents.instructorId, user.adminId), eq(consents.status, 'PENDING')));
  const row = issued.find((c) => containsCode(raw, c.code));
  if (!row) throw badRequest('WRONG_DOCUMENT');

  const signatures = await verifyPdfSignatures(file);
  if (signatures.length === 0) throw badRequest('NOT_SIGNED');
  const last = signatures.at(-1)!;
  if (!last.valid) throw badRequest('INVALID_SIGNATURE');
  if (!last.coversWholeFile) throw badRequest('MODIFIED_AFTER_SIGNING');
  const at = last.signingTime ?? new Date();
  if ((last.validFrom && at < last.validFrom) || (last.validTo && at > last.validTo)) throw badRequest('CERTIFICATE_NOT_VALID');

  const [saved] = await db
    .update(consents)
    .set({
      status: 'SIGNED',
      signedPdf: file,
      signedSha256: sha256(file),
      signerName: last.signerName,
      signerSerial: last.signerSerial,
      signerIssuer: last.issuer,
      certValidFrom: last.validFrom,
      certValidTo: last.validTo,
      signedAt: at,
      originalIntact: file.subarray(0, row.originalPdf.length).equals(row.originalPdf),
      uploadedAt: new Date(),
    })
    .where(eq(consents.id, row.id))
    .returning();
  return summary(saved!, await findUserById(user.adminId));
}

/** Signed consents of a user (newest first), with their instructor. */
export async function history(userId: string) {
  const rows = await db.select().from(consents).where(and(eq(consents.userId, userId), eq(consents.status, 'SIGNED'))).orderBy(desc(consents.uploadedAt));
  return Promise.all(rows.map(async (c) => summary(c, c.instructorId ? await findUserById(c.instructorId) : null)));
}

export async function signedFile(userId: string, consentId?: string) {
  const [row] = await db
    .select()
    .from(consents)
    .where(and(eq(consents.userId, userId), eq(consents.status, 'SIGNED'), consentId ? eq(consents.id, consentId) : undefined))
    .orderBy(desc(consents.uploadedAt))
    .limit(1);
  if (!row?.signedPdf) throw notFound();
  return row;
}
