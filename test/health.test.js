import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { buildApp, freshDb } from './helpers.js';

test('healthz reports ok and db reachable', async () => {
  const { app, close } = await buildApp();
  const res = await request(app).get('/healthz');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, db: true });
  await close();
});

test('migrations create every table with client_id', async () => {
  const { pool, close } = await freshDb();
  const { rows } = await pool.query(`select table_name from information_schema.tables t where table_schema='public' and table_name not in ('clients','schema_migrations','session','branding') and not exists (select 1 from information_schema.columns c where c.table_schema='public' and c.table_name=t.table_name and c.column_name='client_id')`);
  assert.deepEqual(rows, []);
  const { rows: tables } = await pool.query(`select count(*)::int n from information_schema.tables where table_schema='public'`);
  assert.ok(tables[0].n >= 15, 'expected all phase-1 tables');
  await close();
});
