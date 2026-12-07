import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { migrate } from '../src/db/migrate.js';

const locked = `update users set totp_enabled=true, totp_secret_enc='x', totp_fails=3, totp_locked_until=now()+interval '1 hour', totp_last_step=5 where lower(email)='boss@example.com'`;

async function seed(pool) {
  await pool.query("insert into users (email, name, role, approved) values ('boss@example.com','Boss','admin',true), ('other@example.com','O','agent',true)");
  await pool.query(locked);
  await pool.query("update users set totp_enabled=true, totp_secret_enc='y' where email='other@example.com'");
}

test('RESET_2FA_EMAIL clears two-factor for that user only', async () => {
  const { pool, close } = await freshDb();
  await seed(pool);
  await migrate(pool, { reset2faEmail: ' Boss@Example.com ' });
  const { rows } = await pool.query('select email, totp_enabled, totp_secret_enc, totp_fails, totp_locked_until, totp_last_step from users order by email');
  assert.deepEqual(rows[0], { email: 'boss@example.com', totp_enabled: false, totp_secret_enc: null, totp_fails: 0, totp_locked_until: null, totp_last_step: null });
  assert.equal(rows[1].totp_enabled, true);
  assert.equal(rows[1].totp_secret_enc, 'y');
  await close();
});

test('the reset runs once per day, so a restart after re-enrolling keeps the new 2FA', async () => {
  const { pool, close } = await freshDb();
  await seed(pool);
  await migrate(pool, { reset2faEmail: 'boss@example.com' });
  await pool.query(locked);
  await migrate(pool, { reset2faEmail: 'boss@example.com' });
  const { rows } = await pool.query("select totp_enabled from users where email='boss@example.com'");
  assert.equal(rows[0].totp_enabled, true);
  await close();
});

test('the reset is written to the audit log', async () => {
  const { pool, close } = await freshDb();
  await seed(pool);
  await migrate(pool, { reset2faEmail: 'boss@example.com' });
  const { rows } = await pool.query("select action from audit_log where action='2fa_reset'");
  assert.equal(rows.length, 1);
  await close();
});
