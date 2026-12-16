import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { Locale } from '../db/schema.js';

/**
 * Consent document the user signs with their digital certificate.
 * ⚠️ Draft text: it should be reviewed by a legal advisor (health data, GDPR art. 9).
 */

interface ConsentData {
  locale: Locale;
  code: string;
  issuedAt: Date;
  user: { name: string; email: string };
  instructor: { name: string; email: string };
  organization: string;
}

const TEXT = {
  es: {
    title: 'Consentimiento para el acompañamiento en el Método de la Ovulación Billings',
    parties: (d: ConsentData) => [
      `Usuario: ${d.user.name} (${d.user.email})`,
      `Instructor: ${d.instructor.name} (${d.instructor.email})`,
    ],
    paragraphs: (d: ConsentData) => [
      `Mediante este documento, ${d.user.name} da su consentimiento expreso para que ${d.instructor.name}, instructor del Método de la Ovulación Billings, acceda a los datos que registra en ${d.organization} (observaciones diarias, sellos, notas y mensajes) con la única finalidad de enseñarle el método y acompañarle en su aprendizaje.`,
      'Estos datos se refieren a la salud y a la vida sexual y son categorías especiales de datos personales (artículo 9 del Reglamento General de Protección de Datos). El instructor se compromete a tratarlos de forma confidencial, a usarlos solo para la finalidad indicada y a no comunicarlos a terceros.',
      'El Método de la Ovulación Billings se enseña con fines educativos. Este acompañamiento no sustituye el consejo ni la atención médica.',
      `El usuario puede retirar este consentimiento en cualquier momento, comunicándolo a su instructor o eliminando su cuenta desde Ajustes, y ejercer sus derechos de acceso, rectificación, supresión, limitación, oposición y portabilidad (puede descargar sus datos desde Ajustes).`,
      'La retirada del consentimiento no afecta a la licitud del tratamiento realizado antes de retirarlo.',
    ],
    signature: 'Este documento debe firmarse electrónicamente por el usuario con su certificado digital (por ejemplo, con AutoFirma). La firma acredita la aceptación de su contenido.',
    footer: (d: ConsentData) => `Código del documento: ${d.code} · Emitido el ${d.issuedAt.toISOString().slice(0, 10)}`,
    subject: 'Consentimiento instructor',
  },
  en: {
    title: 'Consent for guidance in the Billings Ovulation Method',
    parties: (d: ConsentData) => [`User: ${d.user.name} (${d.user.email})`, `Instructor: ${d.instructor.name} (${d.instructor.email})`],
    paragraphs: (d: ConsentData) => [
      `With this document, ${d.user.name} gives explicit consent for ${d.instructor.name}, instructor of the Billings Ovulation Method, to access the data recorded in ${d.organization} (daily observations, stamps, notes and messages) for the sole purpose of teaching the method and guiding the user's learning.`,
      'These data concern health and sex life and are special categories of personal data (article 9 of the General Data Protection Regulation). The instructor undertakes to treat them confidentially, to use them only for the stated purpose and not to disclose them to third parties.',
      'The Billings Ovulation Method is taught for educational purposes. This guidance does not replace medical advice or care.',
      'The user may withdraw this consent at any time, by telling the instructor or by deleting the account in Settings, and may exercise the rights of access, rectification, erasure, restriction, objection and portability (the data can be downloaded in Settings).',
      'Withdrawing consent does not affect the lawfulness of processing carried out before the withdrawal.',
    ],
    signature: "This document must be signed electronically by the user with their digital certificate (for example, with AutoFirma). The signature proves acceptance of its content.",
    footer: (d: ConsentData) => `Document code: ${d.code} · Issued on ${d.issuedAt.toISOString().slice(0, 10)}`,
    subject: 'Instructor consent',
  },
} as const;

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) > width && line) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export async function buildConsentPdf(d: ConsentData): Promise<Uint8Array> {
  const t = TEXT[d.locale];
  const pdf = await PDFDocument.create();
  pdf.setTitle(t.title);
  pdf.setSubject(`${t.subject} ${d.code}`);
  pdf.setKeywords(['lifecycle-consent', d.code]);
  pdf.setAuthor(d.organization);
  pdf.setCreator(d.organization);
  pdf.setProducer(d.organization);
  pdf.setCreationDate(d.issuedAt);
  pdf.setModificationDate(d.issuedAt);

  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const brand = rgb(0.118, 0.325, 0.431); // #1E536E
  const ink = rgb(0.063, 0.133, 0.169);
  const muted = rgb(0.34, 0.42, 0.46);
  const margin = 56;
  let page: PDFPage = pdf.addPage([595.28, 841.89]); // A4
  const width = page.getWidth() - margin * 2;
  let y = page.getHeight() - margin;

  const write = (text: string, font: PDFFont, size: number, color = ink, gap = 6) => {
    for (const line of wrap(text, font, size, width)) {
      if (y < margin + 60) {
        page = pdf.addPage([595.28, 841.89]);
        y = page.getHeight() - margin;
      }
      page.drawText(line, { x: margin, y, size, font, color });
      y -= size * 1.45;
    }
    y -= gap;
  };

  page.drawRectangle({ x: 0, y: page.getHeight() - 8, width: page.getWidth(), height: 8, color: brand });
  write(d.organization, bold, 11, brand, 10);
  write(t.title, bold, 17, ink, 14);
  for (const p of t.parties(d)) write(p, regular, 11, ink, 2);
  y -= 10;
  for (const p of t.paragraphs(d)) write(p, regular, 11, ink, 10);
  y -= 6;
  write(t.signature, bold, 10.5, brand, 18);
  write(t.footer(d), regular, 9, muted, 0);

  // No object streams: keeps the metadata (and the code) readable in the raw file after signing.
  return pdf.save({ useObjectStreams: false });
}
