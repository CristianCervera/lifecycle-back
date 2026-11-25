import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../config/env.js';

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

const SEND_TIMEOUT_MS = 15_000;

/**
 * Resend over HTTPS. Preferred on hosts that block outbound SMTP ports
 * (e.g. Render free instances block 25/465/587).
 */
export class ResendMailer implements Mailer {
  constructor(private readonly apiKey: string) {}
  async send(message: MailMessage) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.MAIL_FROM, to: [message.to], subject: message.subject, html: message.html, text: message.text }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Resend API error ${res.status}: ${body.slice(0, 300)}`);
    }
  }
}

class SmtpMailer implements Mailer {
  private transporter: Transporter;
  constructor() {
    this.transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
      connectionTimeout: SEND_TIMEOUT_MS,
      greetingTimeout: SEND_TIMEOUT_MS,
      socketTimeout: SEND_TIMEOUT_MS,
    });
  }
  async send(message: MailMessage) {
    await this.transporter.sendMail({ from: env.MAIL_FROM, ...message });
  }
}

/** Development mailer: prints the email (and its links) to the console. */
class ConsoleMailer implements Mailer {
  async send(message: MailMessage) {
    if (env.NODE_ENV === 'test') return;
    console.log(`\n📧 [mail] To: ${message.to}\n   Subject: ${message.subject}\n${message.text}\n`);
  }
}

/**
 * Picks the transport:
 *  1. RESEND_API_KEY → Resend HTTP API
 *  2. SMTP_HOST is smtp.resend.com → Resend HTTP API using SMTP_PASS as key (same credentials)
 *  3. SMTP_HOST → SMTP
 *  4. otherwise → console
 */
export function createMailer(): Mailer {
  const resendKey = env.RESEND_API_KEY ?? (env.SMTP_HOST?.endsWith('resend.com') ? env.SMTP_PASS : undefined);
  if (resendKey) return new ResendMailer(resendKey);
  if (env.SMTP_HOST) return new SmtpMailer();
  return new ConsoleMailer();
}

let mailer: Mailer = createMailer();

export const getMailer = () => mailer;
/** Allows tests to capture outgoing emails. */
export const setMailer = (m: Mailer) => {
  mailer = m;
};
