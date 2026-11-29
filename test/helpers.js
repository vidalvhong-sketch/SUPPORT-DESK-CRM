import { after } from 'node:test';
import { getPool } from '../src/db/pool.js';
import { migrate } from '../src/db/migrate.js';
import { createApp } from '../src/app.js';

export const TEST_DB = process.env.TEST_DATABASE_URL || 'postgres://postgres@localhost:55432/sd_test';
process.env.NODE_ENV = 'test';
process.env.SECRET_KEY ||= Buffer.alloc(32, 7).toString('base64');
process.env.SESSION_SECRET ||= 'test-session-secret';

const openPools = new Set();
after(async () => { for (const p of openPools) await p.end().catch(() => {}); });

export async function freshDb() {
  const pool = getPool(TEST_DB);
  openPools.add(pool);
  await pool.query('drop schema if exists public cascade; create schema public;');
  await migrate(pool);
  return { pool, close: async () => { if (openPools.delete(pool)) await pool.end(); } };
}

export async function buildApp(overrides = {}) {
  const { pool, close } = await freshDb();
  const app = createApp({ pool, env: { NODE_ENV: 'test', ...(overrides.env || {}) }, ...overrides, });
  return { app, pool, close };
}

import request from 'supertest';
export async function loginAs(app, role = 'agent', email = `${role}@example.com`, name = role) {
  const agent = request.agent(app);
  const res = await agent.post('/auth/test-login').send({ email, role, name });
  if (res.status !== 200) throw new Error('test-login failed ' + res.status + ' ' + JSON.stringify(res.body));
  agent.userId = res.body.id;
  return agent;
}
export const fakeGoogle = (map) => ({ verifyIdToken: async (cred) => { if (!map[cred]) throw new Error('bad token'); return map[cred]; } });
