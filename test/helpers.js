import { getPool } from '../src/db/pool.js';
import { migrate } from '../src/db/migrate.js';
import { createApp } from '../src/app.js';

export const TEST_DB = process.env.TEST_DATABASE_URL || 'postgres://postgres@localhost:55432/sd_test';
process.env.NODE_ENV = 'test';
process.env.SECRET_KEY ||= Buffer.alloc(32, 7).toString('base64');
process.env.SESSION_SECRET ||= 'test-session-secret';

export async function freshDb() {
  const pool = getPool(TEST_DB);
  await pool.query('drop schema if exists public cascade; create schema public;');
  await migrate(pool);
  return { pool, close: () => pool.end() };
}

export async function buildApp(overrides = {}) {
  const { pool, close } = await freshDb();
  const app = createApp({ pool, env: { NODE_ENV: 'test', ...(overrides.env || {}) }, ...overrides, });
  return { app, pool, close };
}
