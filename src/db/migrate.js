import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPool } from './pool.js';
import { config } from '../config.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');

// RESET_2FA_EMAIL: emergency switch for a locked-out user. Clears their 2FA so they can sign in with Google and scan a new QR code.
// Runs at most once per email per day (UTC), so restarts after re-enrolling don't wipe the new 2FA. Remove the variable afterwards.
async function reset2fa(pool, email) {
  const e = email.trim().toLowerCase();
  if (!e) return;
  const key = `2fa-reset:${e}:${new Date().toISOString().slice(0, 10)}`;
  const { rowCount: done } = await pool.query('select 1 from schema_migrations where name=$1', [key]);
  if (done) return;
  const { rows } = await pool.query(
    `update users set totp_enabled=false, totp_secret_enc=null, totp_fails=0, totp_locked_until=null, totp_last_step=null
     where lower(email)=$1 returning id`, [e]);
  await pool.query('insert into schema_migrations (name) values ($1)', [key]);
  for (const r of rows) await pool.query("insert into audit_log (user_id, action, detail) values ($1, '2fa_reset', $2)", [r.id, { via: 'RESET_2FA_EMAIL' }]);
  console.log(rows.length ? `2FA reset for ${e}` : `RESET_2FA_EMAIL: no user ${e}`);
}

export async function migrate(pool, { bootstrapAdminEmail = config.BOOTSTRAP_ADMIN_EMAIL, reset2faEmail = config.RESET_2FA_EMAIL } = {}) {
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
  if (reset2faEmail) await reset2fa(pool, reset2faEmail);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pool = getPool(config.DATABASE_URL);
  migrate(pool).then(() => { console.log('migrations done'); return pool.end(); }).catch((e) => { console.error(e); process.exit(1); });
}
