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

class SmtpMailer implements Mailer {
  private transporter: Transporter;
  constructor() {
    this.transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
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

let mailer: Mailer = env.SMTP_HOST ? new SmtpMailer() : new ConsoleMailer();

export const getMailer = () => mailer;
/** Allows tests to capture outgoing emails. */
export const setMailer = (m: Mailer) => {
  mailer = m;
};
