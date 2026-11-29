import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPool } from './pool.js';
import { config } from '../config.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');

export async function migrate(pool, { bootstrapAdminEmail = config.BOOTSTRAP_ADMIN_EMAIL } = {}) {
  await pool.query('create table if not exists schema_migrations (name text primary key, run_at timestamptz not null default now())');
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    const { rowCount } = await pool.query('select 1 from schema_migrations where name=$1', [f]);
    if (rowCount) continue;
    const sql = await fs.readFile(path.join(dir, f), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query(sql);
      await client.query('insert into schema_migrations (name) values ($1)', [f]);
      await client.query('commit');
    } catch (e) { await client.query('rollback'); throw e; } finally { client.release(); }
  }
  if (bootstrapAdminEmail) {
    const { rows } = await pool.query('select count(*)::int n from users');
    if (rows[0].n === 0) await pool.query("insert into users (email, name, role, approved) values ($1, '', 'admin', true)", [bootstrapAdminEmail.trim()]);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pool = getPool(config.DATABASE_URL);
  migrate(pool).then(() => { console.log('migrations done'); return pool.end(); }).catch((e) => { console.error(e); process.exit(1); });
}
