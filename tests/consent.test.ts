import { SignPdf } from '@signpdf/signpdf';
import { pdflibAddPlaceholder } from '@signpdf/placeholder-pdf-lib';
import { P12Signer } from '@signpdf/signer-p12';
import forge from 'node-forge';
import { PDFDocument } from 'pdf-lib';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app, createActiveUser, createAdmin } from './helpers.js';

const as = (token: string) => ({ Authorization: `Bearer ${token}` });
let p12: Buffer;
let expiredP12: Buffer;

function makeP12(notBefore: Date, notAfter: Date) {
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = notBefore;
  cert.validity.notAfter = notAfter;
  const attrs = [
    { name: 'commonName', value: 'LUCIA PRUEBA EJEMPLO - 12345678Z' },
    { type: '2.5.4.5', value: 'IDCES-12345678Z' },
  ];
  cert.setSubject(attrs);
  cert.setIssuer([{ name: 'commonName', value: 'Test CA' }]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const asn = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], 'pass', { algorithm: '3des' });
  return Buffer.from(forge.asn1.toDer(asn).getBytes(), 'binary');
}

async function sign(original: Buffer, cert = p12) {
  const doc = await PDFDocument.load(original);
  pdflibAddPlaceholder({ pdfDoc: doc, reason: 'Consentimiento', contactInfo: '', name: 'Lucía', location: 'ES' });
  const withPlaceholder = Buffer.from(await doc.save({ useObjectStreams: false }));
  return new SignPdf().sign(withPlaceholder, new P12Signer(cert, { passphrase: 'pass' }));
}

const code = async (r: PromiseLike<{ body: { error?: { code?: string } } }>) => (await r).body.error?.code;
const upload = (token: string, pdf: Buffer) =>
  request(app).post('/api/consent').set(as(token)).set('Content-Type', 'application/pdf').send(pdf);

async function download(token: string) {
  const res = await request(app).get('/api/consent/document').set(as(token)).buffer(true).parse((r, cb) => {
    const chunks: Buffer[] = [];
    r.on('data', (c: Buffer) => chunks.push(c));
    r.on('end', () => cb(null, Buffer.concat(chunks)));
  });
  expect(res.status).toBe(200);
  expect(res.headers['content-type']).toBe('application/pdf');
  return res.body as Buffer;
}

describe('consent signed with a digital certificate', () => {
  beforeAll(() => {
    const now = Date.now();
    p12 = makeP12(new Date(now - 86400000), new Date(now + 365 * 86400000));
    expiredP12 = makeP12(new Date(now - 3 * 86400000), new Date(now - 86400000));
  });

  it('blocks the chart for the instructor until the user signs, then both can see the document', async () => {
    const instructor = await createAdmin();
    const user = await createActiveUser(instructor.token, undefined, { consent: false });

    const state = await request(app).get('/api/consent').set(as(user.token));
    expect(state.body).toMatchObject({ required: true, current: null, instructor: { id: instructor.user.id } });

    // Without consent the instructor sees nothing of the chart
    await request(app).get(`/api/admin/users/${user.id}/cycles`).set(as(instructor.token)).expect(403);
    const list = await request(app).get('/api/admin/users').set(as(instructor.token));
    expect(list.body.users[0]).toMatchObject({ consentPending: true, currentCycle: null, lastObservation: null });

    const original = await download(user.token);
    // Same document if downloaded again
    expect((await download(user.token)).equals(original)).toBe(true);

    // Unsigned, tampered or foreign documents are rejected
    expect(await code(upload(user.token, original))).toBe('NOT_SIGNED');
    const signed = await sign(original);
    // One byte changed inside the signed range
    const tampered = Buffer.from(signed);
    const at = tampered.indexOf('/Producer');
    tampered[at + 12] = tampered[at + 12]! ^ 1;
    expect(await code(upload(user.token, tampered))).toBe('INVALID_SIGNATURE');
    expect(await code(upload(user.token, Buffer.concat([signed, Buffer.from('\n% appended')])))).toBe('MODIFIED_AFTER_SIGNING');
    expect(await code(upload(user.token, Buffer.from('hola')))).toBe('NOT_A_PDF');
    expect(await code(upload(user.token, await sign(Buffer.from(await (await PDFDocument.create()).save()))))).toBe('WRONG_DOCUMENT');
    expect(await code(upload(user.token, await sign(original, expiredP12)))).toBe('CERTIFICATE_NOT_VALID');

    const ok = await upload(user.token, signed).expect(201);
    expect(ok.body.consent).toMatchObject({ status: 'SIGNED', signerName: 'LUCIA PRUEBA EJEMPLO - 12345678Z', signerSerial: 'IDCES-12345678Z' });
    expect((await upload(user.token, signed)).status).toBe(409);
    expect((await request(app).get('/api/consent').set(as(user.token))).body).toMatchObject({ required: false, current: { code: ok.body.consent.code } });

    // The user and the instructor can open the signed file
    const mine = await request(app).get('/api/consent/signed').set(as(user.token)).expect(200);
    expect(mine.headers['content-type']).toBe('application/pdf');
    const detail = await request(app).get(`/api/admin/users/${user.id}/consent`).set(as(instructor.token)).expect(200);
    expect(detail.body).toMatchObject({ required: false, history: [{ signerSerial: 'IDCES-12345678Z' }] });
    await request(app).get(`/api/admin/users/${user.id}/consent/${ok.body.consent.id}/pdf`).set(as(instructor.token)).expect(200);

    // Chart now visible
    await request(app).get(`/api/admin/users/${user.id}/cycles`).set(as(instructor.token)).expect(200);
    expect((await request(app).get('/api/admin/users').set(as(instructor.token))).body.users[0].consentPending).toBe(false);

    // Another instructor cannot read it
    const other = await createAdmin();
    await request(app).get(`/api/admin/users/${user.id}/consent`).set(as(other.token)).expect(404);
  });
});
