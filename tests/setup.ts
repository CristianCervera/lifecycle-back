import { afterAll, beforeAll } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = '';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-0123456789';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-0123456789';
process.env.APP_URL = 'http://app.test';

const { getDb, closeDb } = await import('../src/db/client.js');

beforeAll(async () => {
  await getDb().migrate();
});

afterAll(async () => {
  await closeDb();
});
