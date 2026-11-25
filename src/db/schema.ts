import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

export const roleEnum = pgEnum('role', ['USER', 'ADMIN']);
export const userStatusEnum = pgEnum('user_status', ['PENDING', 'ACTIVE', 'DISABLED']);
export const localeEnum = pgEnum('locale', ['en', 'es']);
export const tokenTypeEnum = pgEnum('token_type', ['INVITATION', 'PASSWORD_RESET', 'REFRESH']);

/** Bleeding observed during the day. */
export const bleedingEnum = pgEnum('bleeding', ['NONE', 'SPOTTING', 'LIGHT', 'MODERATE', 'HEAVY']);
/** What the woman FEELS at the vulva during the day (the key Billings observation). */
export const sensationEnum = pgEnum('sensation', ['DRY', 'MOIST', 'WET', 'SLIPPERY']);
/** What she SEES (mucus appearance). */
export const mucusEnum = pgEnum('mucus', ['NONE', 'STICKY', 'CREAMY', 'CLOUDY_STRETCHY', 'CLEAR_STRETCHY']);

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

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
    ...timestamps,
  },
  (t) => [uniqueIndex('users_email_unique').on(sql`lower(${t.email})`), index('users_admin_idx').on(t.adminId)],
);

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
    ...timestamps,
  },
  (t) => [uniqueIndex('observations_user_date_unique').on(t.userId, t.date)],
);

export const feedback = pgTable(
  'feedback',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** User that receives the feedback. */
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id').references(() => users.id, { onDelete: 'set null' }),
    /** Optional day the comment refers to. */
    date: date('date', { mode: 'string' }),
    body: text('body').notNull(),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('feedback_user_idx').on(t.userId)],
);

export type User = typeof users.$inferSelect;
export type Observation = typeof observations.$inferSelect;
export type Feedback = typeof feedback.$inferSelect;
export type Role = (typeof roleEnum.enumValues)[number];
export type Locale = (typeof localeEnum.enumValues)[number];
export type Bleeding = (typeof bleedingEnum.enumValues)[number];
export type Sensation = (typeof sensationEnum.enumValues)[number];
export type Mucus = (typeof mucusEnum.enumValues)[number];

/** One-off maintenance tasks already executed (so they never run twice). */
export const maintenanceRuns = pgTable('maintenance_runs', {
  key: varchar('key', { length: 255 }).primaryKey(),
  details: text('details'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
