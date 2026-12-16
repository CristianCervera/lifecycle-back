import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';

/**
 * Verification of PDF digital signatures (PAdES / adbe.pkcs7.detached), as produced by
 * AutoFirma, Adobe Acrobat and similar tools with a personal certificate.
 *
 * It checks the cryptographic integrity of each signature (the signed bytes have not changed)
 * and reads the signer certificate. It does NOT check revocation (OCSP/CRL) nor the chain
 * against official trust lists.
 */

export interface PdfSignature {
  valid: boolean;
  /** The signature covers the file up to its last byte (nothing was added afterwards). */
  coversWholeFile: boolean;
  signerName: string | null;
  signerSerial: string | null;
  issuer: string | null;
  validFrom: Date | null;
  validTo: Date | null;
  signingTime: Date | null;
}

const OID = {
  commonName: '2.5.4.3',
  surname: '2.5.4.4',
  serialNumber: '2.5.4.5',
  organization: '2.5.4.10',
  givenName: '2.5.4.42',
  signingTime: '1.2.840.113549.1.9.5',
};

function attr(name: pkijs.RelativeDistinguishedNames, oid: string): string | null {
  const found = name.typesAndValues.find((tv) => tv.type === oid);
  return found ? String((found.value as { valueBlock: { value: string } }).valueBlock.value) : null;
}

function signatureBlocks(pdf: Buffer) {
  const text = pdf.toString('latin1');
  const re = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
  const blocks: { range: [number, number, number, number]; contents: Buffer }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const range = [m[1], m[2], m[3], m[4]].map(Number) as [number, number, number, number];
    const [a, b, c] = range;
    // The gap between both ranges holds "<hex>" with the CMS signature
    const hex = text.slice(a + b, c).replace(/[<>\s]/g, '');
    if (!/^[0-9a-fA-F]+$/.test(hex)) continue;
    blocks.push({ range, contents: Buffer.from(hex.replace(/(00)+$/, ''), 'hex') });
  }
  return blocks;
}

export async function verifyPdfSignatures(pdf: Buffer): Promise<PdfSignature[]> {
  const results: PdfSignature[] = [];
  for (const { range, contents } of signatureBlocks(pdf)) {
    const [a, b, c, d] = range;
    const signedBytes = Buffer.concat([pdf.subarray(a, a + b), pdf.subarray(c, c + d)]);
    const result: PdfSignature = {
      valid: false,
      coversWholeFile: a === 0 && c + d === pdf.length,
      signerName: null,
      signerSerial: null,
      issuer: null,
      validFrom: null,
      validTo: null,
      signingTime: null,
    };
    try {
      const asn1 = asn1js.fromBER(new Uint8Array(contents).buffer);
      if (asn1.offset === -1) throw new Error('Bad CMS');
      const signed = new pkijs.SignedData({ schema: new pkijs.ContentInfo({ schema: asn1.result }).content });
      const verification = await signed.verify({
        signer: 0,
        data: new Uint8Array(signedBytes).buffer,
        checkChain: false,
        extendedMode: true,
      });
      result.valid = verification.signatureVerified === true;
      const cert = verification.signerCertificate as pkijs.Certificate | undefined;
      if (cert) {
        const given = attr(cert.subject, OID.givenName);
        const surname = attr(cert.subject, OID.surname);
        result.signerName = attr(cert.subject, OID.commonName) ?? ([given, surname].filter(Boolean).join(' ') || null);
        result.signerSerial = attr(cert.subject, OID.serialNumber);
        result.issuer = attr(cert.issuer, OID.commonName) ?? attr(cert.issuer, OID.organization);
        result.validFrom = cert.notBefore.value;
        result.validTo = cert.notAfter.value;
      }
      const signingTime = signed.signerInfos[0]?.signedAttrs?.attributes.find((x) => x.type === OID.signingTime);
      if (signingTime) result.signingTime = (signingTime.values[0] as asn1js.UTCTime).toDate();
    } catch {
      result.valid = false;
    }
    results.push(result);
  }
  return results;
}
