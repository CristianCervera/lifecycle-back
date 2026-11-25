import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { drizzle as drizzlePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { env } from '../config/env.js';
import * as schema from './schema.js';

export type Database = NodePgDatabase<typeof schema>;

const migrationsFolder = path.resolve(import.meta.dirname, '../../drizzle');

let instance: { db: Database; close: () => Promise<void>; migrate: () => Promise<void> } | undefined;

/**
 * Creates the database connection.
 * - With DATABASE_URL → real PostgreSQL (node-postgres).
 * - Without it → embedded PostgreSQL via PGlite (in-memory for tests, ./.pgdata otherwise).
 */
function create() {
  if (env.DATABASE_URL) {
    const pool = new pg.Pool({ connectionString: env.DATABASE_URL });
    const db = drizzlePg(pool, { schema });
    return { db, close: () => pool.end(), migrate: () => migratePg(db, { migrationsFolder }) };
  }
  let dataDir: string | undefined;
  if (env.NODE_ENV !== 'test') {
    dataDir = path.resolve(env.PGLITE_DIR);
    mkdirSync(dataDir, { recursive: true });
  }
  const client = new PGlite(dataDir);
  const db = drizzlePglite(client, { schema });
  return {
    // PGlite and node-postgres share the same query-builder API.
    db: db as unknown as Database,
    close: () => client.close(),
    migrate: () => migratePglite(db, { migrationsFolder }),
  };
}

export function getDb() {
  instance ??= create();
  return instance;
}

export const db = new Proxy({} as Database, {
  get(_target, prop, receiver) {
    return Reflect.get(getDb().db, prop, receiver);
  },
});

export async function closeDb() {
  if (instance) {
    await instance.close();
    instance = undefined;
  }
}
