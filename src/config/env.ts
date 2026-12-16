import 'dotenv/config';
import { z } from 'zod';

const bool = z
  .string()
  .optional()
  .transform((v) => v === 'true' || v === '1');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  APP_URL: z.string().url().default('http://localhost:5173'),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  DATABASE_URL: z.string().optional().transform((v) => (v ? v : undefined)),
  PGLITE_DIR: z.string().default('./.pgdata'),
  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  ACCESS_TOKEN_TTL_MINUTES: z.coerce.number().int().positive().default(15),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  INVITATION_TTL_HOURS: z.coerce.number().int().positive().default(72),
  PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().positive().default(60),
  SMTP_HOST: z.string().optional().transform((v) => (v ? v : undefined)),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: bool,
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  RESEND_API_KEY: z.string().optional().transform((v) => (v ? v : undefined)),
  MAIL_FROM: z.string().default('Lifecycle <no-reply@lifecycle.app>'),
  /** Same-origin deployments (front proxies /api) can use 'lax'; cross-site needs 'none'. */
  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  /** Number of proxies in front of the app (Render: 1). */
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),
  /** If both are set, the first administrator is created on startup when none exists. */
  SEED_ADMIN_EMAIL: z.string().optional().transform((v) => (v ? v.trim().toLowerCase() : undefined)),
  SEED_ADMIN_PASSWORD: z.string().optional().transform((v) => (v ? v : undefined)),
  SEED_ADMIN_FIRST_NAME: z.string().default('Admin'),
  SEED_ADMIN_LAST_NAME: z.string().default(''),
  /** Web Push (VAPID). If empty, a key pair is generated once and stored in the database. */
  VAPID_PUBLIC_KEY: z.string().optional().transform((v) => (v ? v : undefined)),
  VAPID_PRIVATE_KEY: z.string().optional().transform((v) => (v ? v : undefined)),
  VAPID_SUBJECT: z.string().default('mailto:no-reply@lifecycle.app'),
  /** Name shown as organisation in the consent document. */
  CONSENT_ORGANIZATION: z.string().default('Lifecycle'),
  /** Secret for the external cron that triggers reminders (POST /api/internal/reminders/run). */
  CRON_SECRET: z.string().optional().transform((v) => (v ? v : undefined)),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('❌ Invalid environment configuration', parsed.error.flatten().fieldErrors);
  throw new Error('Invalid environment configuration');
}

export const env = parsed.data;
export const corsOrigins = env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean);
