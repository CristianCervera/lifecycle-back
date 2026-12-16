import express, { Router, type Response } from 'express';
import { authId, requireAuth } from '../../middleware/auth.js';
import { parse } from '../../middleware/validate.js';
import { uuid } from '../schemas.js';
import * as consent from './service.js';

export function sendPdf(res: Response, pdf: Buffer, filename: string, inline = true) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${filename}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(pdf);
}

export const consentRouter = Router();
consentRouter.use(requireAuth);

consentRouter.get('/', async (req, res) => {
  res.json(await consent.consentState(authId(req)));
});

/** The document to download and sign with the digital certificate. */
consentRouter.get('/document', async (req, res) => {
  const doc = await consent.documentToSign(authId(req));
  sendPdf(res, doc.originalPdf, `consentimiento-${doc.code}.pdf`, false);
});

/** Upload of the signed PDF (body: application/pdf). */
consentRouter.post(
  '/',
  express.raw({ type: ['application/pdf', 'application/octet-stream'], limit: consent.MAX_PDF_BYTES + 1024 }),
  async (req, res) => {
    const file = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    res.status(201).json({ consent: await consent.uploadSigned(authId(req), file) });
  },
);

consentRouter.get('/signed', async (req, res) => {
  const row = await consent.signedFile(authId(req));
  sendPdf(res, row.signedPdf!, `consentimiento-firmado-${row.code}.pdf`);
});

consentRouter.get('/signed/:id', async (req, res) => {
  const row = await consent.signedFile(authId(req), parse(uuid, req.params.id));
  sendPdf(res, row.signedPdf!, `consentimiento-firmado-${row.code}.pdf`);
});
