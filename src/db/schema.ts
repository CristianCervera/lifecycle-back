import { sql } from 'drizzle-orm';
import {
  boolean,
  customType,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

/** SUPERADMIN manages everyone; ADMIN is the Billings instructor of their users; USER charts. */
export const roleEnum = pgEnum('role', ['USER', 'ADMIN', 'SUPERADMIN']);
export const userStatusEnum = pgEnum('user_status', ['PENDING', 'ACTIVE', 'DISABLED']);
export const localeEnum = pgEnum('locale', ['en', 'es']);
export const tokenTypeEnum = pgEnum('token_type', ['INVITATION', 'PASSWORD_RESET', 'REFRESH']);

/** Bleeding observed during the day. */
export const bleedingEnum = pgEnum('bleeding', ['NONE', 'SPOTTING', 'LIGHT', 'MODERATE', 'HEAVY']);
/** What the woman FEELS at the vulva during the day (the key Billings observation). */
export const sensationEnum = pgEnum('sensation', ['DRY', 'MOIST', 'WET', 'SLIPPERY']);
/** What she SEES (mucus appearance). */
export const mucusEnum = pgEnum('mucus', [
  'NONE',
  'STICKY',
  'CREAMY',
  'CLOUDY_STRETCHY',
  'CLEAR_STRETCHY',
  'CRUMBLY',
  'CLOUDY',
  'WATERY',
  'CLEAR',
  'BLOOD_TINGED',
]);

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

/** Binary column (PDF files, profile photos). */
const bytea = customType<{ data: Buffer; driverData: Buffer | Uint8Array }>({
  dataType: () => 'bytea',
  fromDriver: (value) => Buffer.from(value),
  toDriver: (value) => value,
});

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: varchar('email', { length: 255 }).notNull(),
    passwordHash: text('password_hash'),
    firstName: varchar('first_name', { length: 100 }).notNull(),
    lastName: varchar('last_name', { length: 100 }).notNull().default(''),
    role: roleEnum('role').notNull().default('USER'),
    status: userStatusEnum('status').notNull().default('PENDING'),
    locale: localeEnum('locale').notNull().default('es'),
    /** Admin (instructor) that supervises this user. */
    adminId: uuid('admin_id').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    /** Secret of the private calendar feed (.ics) to subscribe from the phone's calendar. */
    calendarToken: varchar('calendar_token', { length: 64 }),
    /** Random id of the current profile photo (changes on every upload; its URL is unguessable). */
    avatarToken: varchar('avatar_token', { length: 64 }),
    /** When the person accepted the terms, the privacy policy and the processing of their health data (sign-up). */
    termsAcceptedAt: timestamp('terms_accepted_at', { withTimezone: true }),
    /** Version (date) of the legal texts that were accepted. */
    termsVersion: varchar('terms_version', { length: 20 }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('users_email_unique').on(sql`lower(${t.email})`),
    index('users_admin_idx').on(t.adminId),
    uniqueIndex('users_calendar_token_unique').on(t.calendarToken),
    uniqueIndex('users_avatar_token_unique').on(t.avatarToken),
  ],
);

/** Profile photo (kept apart so user queries never load the image bytes). */
export const avatars = pgTable('avatars', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  mimeType: varchar('mime_type', { length: 20 }).notNull(),
  data: bytea('data').notNull(),
  ...timestamps,
});

export const tokens = pgTable(
  'tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: tokenTypeEnum('type').notNull(),
    tokenHash: varchar('token_hash', { length: 128 }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('tokens_hash_unique').on(t.tokenHash), index('tokens_user_type_idx').on(t.userId, t.type)],
);

export const observations = pgTable(
  'observations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Calendar day of the observation (no timezone). */
    date: date('date', { mode: 'string' }).notNull(),
    bleeding: bleedingEnum('bleeding').notNull().default('NONE'),
    sensation: sensationEnum('sensation').notNull().default('DRY'),
    mucus: mucusEnum('mucus').notNull().default('NONE'),
    /** Explicitly marked as Peak day by the user (overrides automatic detection). */
    peak: boolean('peak').notNull().default(false),
    intercourse: boolean('intercourse').notNull().default(false),
    notes: text('notes'),
    /** What she felt / saw, in her own words (as the method recommends). */
    sensationText: varchar('sensation_text', { length: 200 }),
    mucusText: varchar('mucus_text', { length: 200 }),
    /** Marked by hand as the first day of a period (only bleeding after a Peak starts a cycle otherwise). */
    startsCycle: boolean('starts_cycle').notNull().default(false),
    /** Chart symbol chosen by the woman (null = the one suggested by the rules). */
    symbol: varchar('symbol', { length: 32 }),
    ...timestamps,
  },
  (t) => [uniqueIndex('observations_user_date_unique').on(t.userId, t.date)],
);


export type User = typeof users.$inferSelect;
export type Observation = typeof observations.$inferSelect;
export type Role = (typeof roleEnum.enumValues)[number];
export type Locale = (typeof localeEnum.enumValues)[number];
export type Bleeding = (typeof bleedingEnum.enumValues)[number];
export type Sensation = (typeof sensationEnum.enumValues)[number];
export type Mucus = (typeof mucusEnum.enumValues)[number];


/** Browser push subscriptions (one per device / browser). */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull(),
    p256dh: varchar('p256dh', { length: 255 }).notNull(),
    auth: varchar('auth', { length: 255 }).notNull(),
    userAgent: varchar('user_agent', { length: 255 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('push_subscriptions_endpoint_unique').on(t.endpoint), index('push_subscriptions_user_idx').on(t.userId)],
);

/** Daily reminder preferences (one row per user that configured it). */
export const reminders = pgTable('reminders', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull().default(false),
  /** Local time "HH:MM" in the user's time zone. */
  time: varchar('time', { length: 5 }).notNull().default('20:00'),
  timeZone: varchar('time_zone', { length: 64 }).notNull().default('Europe/Madrid'),
  /** Local date of the last reminder sent (avoids sending twice the same day). */
  lastSentOn: date('last_sent_on', { mode: 'string' }),
  ...timestamps,
});

/** Server-generated configuration (e.g. VAPID keys when not provided by env). */
export const appConfig = pgTable('app_config', {
  key: varchar('key', { length: 100 }).primaryKey(),
  value: text('value').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;
export type Reminder = typeof reminders.$inferSelect;

/** Charting profile: the user's Basic Infertile Pattern (BIP / PBI), set by the user or their instructor. */
export const chartingProfiles = pgTable('charting_profiles', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  bipSensation: sensationEnum('bip_sensation').notNull().default('DRY'),
  bipMucus: mucusEnum('bip_mucus').notNull().default('NONE'),
  ...timestamps,
});

export const coupleStatusEnum = pgEnum('couple_status', ['PENDING', 'ACCEPTED']);

/** Two linked accounts that share one chart (the chart of `chartOwnerId`), one instructor and one chat. */
export const couples = pgTable(
  'couples',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    requesterId: uuid('requester_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    partnerId: uuid('partner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: coupleStatusEnum('status').notNull().default('PENDING'),
    /** Whose chart is shared (one of the two members): decided from the data when the link is accepted. */
    chartOwnerId: uuid('chart_owner_id').notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('couples_requester_idx').on(t.requesterId), index('couples_partner_idx').on(t.partnerId)],
);
export type Couple = typeof couples.$inferSelect;

/**
 * Chat between a user and their instructor. One conversation per USER (`userId`);
 * `senderId` is the user or the staff member (instructor / superadmin) who wrote it.
 */
/** Private notes of the instructor about a day of a chart (one per day; not shown to the user). */
export const dayNotes = pgTable(
  'day_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Chart owner. */
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    date: date('date', { mode: 'string' }).notNull(),
    body: text('body').notNull(),
    authorId: uuid('author_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('day_notes_user_date_idx').on(t.userId, t.date)],
);

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    senderId: uuid('sender_id').references(() => users.id, { onDelete: 'set null' }),
    body: text('body').notNull(),
    /** Optional day of the chart the message is about. */
    date: date('date', { mode: 'string' }),
    /** When the other party read it. */
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('messages_user_created_idx').on(t.userId, t.createdAt)],
);
export type Message = typeof messages.$inferSelect;


export const consentStatusEnum = pgEnum('consent_status', ['PENDING', 'SIGNED']);

/**
 * Consent of a user for their instructor, signed with a digital certificate (PAdES).
 * One row per document issued; the signed PDF is kept as uploaded.
 */
export const consents = pgTable(
  'consents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Instructor the consent is given to. */
    instructorId: uuid('instructor_id').references(() => users.id, { onDelete: 'set null' }),
    /** Unique code printed in the document: ties the signed file to this row. */
    code: varchar('code', { length: 32 }).notNull(),
    status: consentStatusEnum('status').notNull().default('PENDING'),
    locale: localeEnum('locale').notNull(),
    originalPdf: bytea('original_pdf').notNull(),
    originalSha256: varchar('original_sha256', { length: 64 }).notNull(),
    signedPdf: bytea('signed_pdf'),
    signedSha256: varchar('signed_sha256', { length: 64 }),
    signerName: text('signer_name'),
    /** Certificate serialNumber attribute (in Spanish certificates, usually the NIF). */
    signerSerial: varchar('signer_serial', { length: 100 }),
    signerIssuer: text('signer_issuer'),
    certValidFrom: timestamp('cert_valid_from', { withTimezone: true }),
    certValidTo: timestamp('cert_valid_to', { withTimezone: true }),
    signedAt: timestamp('signed_at', { withTimezone: true }),
    /** The signed file is exactly the issued document plus the signature (incremental update). */
    originalIntact: boolean('original_intact'),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('consents_code_unique').on(t.code), index('consents_user_idx').on(t.userId)],
);
export type Consent = typeof consents.$inferSelect;

export const appointmentStatusEnum = pgEnum('appointment_status', ['SCHEDULED', 'CANCELLED']);

/** Appointment between an instructor and a user (the chart owner: linked accounts share it). */
export const appointments = pgTable(
  'appointments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    instructorId: uuid('instructor_id').references(() => users.id, { onDelete: 'set null' }),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    durationMinutes: integer('duration_minutes').notNull().default(60),
    /** Time zone it was scheduled in (for the 8:00 reminder and texts). */
    timeZone: varchar('time_zone', { length: 64 }).notNull().default('Europe/Madrid'),
    location: varchar('location', { length: 200 }),
    /** Video call link (e.g. Google Meet), can be added until the appointment ends. */
    meetingUrl: varchar('meeting_url', { length: 500 }),
    /** Instructor's private notes of the session (never shown to the user). */
    staffNotes: text('staff_notes'),
    staffNotesUpdatedAt: timestamp('staff_notes_updated_at', { withTimezone: true }),
    notes: text('notes'),
    status: appointmentStatusEnum('status').notNull().default('SCHEDULED'),
    /** Reminders already sent (or skipped because their moment had passed when scheduling). */
    reminded24hAt: timestamp('reminded_24h_at', { withTimezone: true }),
    remindedMorningAt: timestamp('reminded_morning_at', { withTimezone: true }),
    reminded1hAt: timestamp('reminded_1h_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('appointments_user_idx').on(t.userId, t.startsAt), index('appointments_instructor_idx').on(t.instructorId, t.startsAt)],
);

export type Appointment = typeof appointments.$inferSelect;
