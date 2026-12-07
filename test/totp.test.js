import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { generateSync } from 'otplib';
import { buildApp, fakeGoogle } from './helpers.js';
import { decrypt } from '../src/lib/crypto.js';

const google = fakeGoogle({ good: { email: 'ana@example.com', name: 'Ana' } });

async function signedIn(extra = {}) {
  let t = new Date('2026-12-01T00:00:00Z').getTime();
  const ctx = await buildApp({ google, now: () => new Date(t), ...extra });
  await ctx.pool.query("insert into users (email, name, role, approved) values ('ana@example.com','Ana','agent',true)");
  await ctx.pool.query('update branding set require_2fa=true');
  await ctx.pool.query("update branding set company_name='Purenyx Support'");
  const agent = request.agent(ctx.app);
  await agent.post('/auth/google').send({ credential: 'good' });
  return { ...ctx, agent, advance: (ms) => { t += ms; } };
}
async function secretOf(pool) {
  const { rows } = await pool.query("select totp_secret_enc from users where email='ana@example.com'");
  return decrypt(rows[0].totp_secret_enc);
}

test('setup returns otpauth url with issuer', async () => {
  const { agent, close } = await signedIn();
  const res = await agent.post('/auth/2fa/setup');
  assert.equal(res.status, 200);
  assert.match(res.body.otpauthUrl, /^otpauth:\/\/totp\/.*issuer=Purenyx%20Support/);
  assert.match(res.body.qrDataUrl, /^data:image\/png;base64,/);
  await close();
});

test('valid code enables 2fa and unlocks api', async () => {
  const { agent, pool, close } = await signedIn();
  await agent.post('/auth/2fa/setup');
  const code = generateSync({ secret: await secretOf(pool) });
  const res = await agent.post('/auth/2fa/verify').send({ code });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true });
  const { rows } = await pool.query("select totp_enabled from users where email='ana@example.com'");
  assert.equal(rows[0].totp_enabled, true);
  const api = await agent.get('/api/does-not-exist');
  assert.equal(api.status, 404);
  await close();
});

test('wrong code rejected', async () => {
  const { agent, close } = await signedIn();
  await agent.post('/auth/2fa/setup');
  const res = await agent.post('/auth/2fa/verify').send({ code: '000000' });
  assert.equal(res.status, 401);
  assert.deepEqual(res.body, { error: 'bad_code' });
  await close();
});

test('sixth attempt is locked, and unlocks after 10 minutes', async () => {
  const { agent, pool, close, advance } = await signedIn();
  await agent.post('/auth/2fa/setup');
  for (let i = 0; i < 5; i++) await agent.post('/auth/2fa/verify').send({ code: '000000' });
  const code = generateSync({ secret: await secretOf(pool) });
  const locked = await agent.post('/auth/2fa/verify').send({ code });
  assert.equal(locked.status, 429);
  assert.deepEqual(locked.body, { error: 'locked' });
  advance(10 * 60 * 1000 + 1000);
  const ok = await agent.post('/auth/2fa/verify').send({ code: generateSync({ secret: await secretOf(pool) }) });
  assert.equal(ok.status, 200);
  await close();
});

test('setup refused once enabled', async () => {
  const { agent, pool, close } = await signedIn();
  await agent.post('/auth/2fa/setup');
  await agent.post('/auth/2fa/verify').send({ code: generateSync({ secret: await secretOf(pool) }) });
  const res = await agent.post('/auth/2fa/setup');
  assert.equal(res.status, 409);
  await close();
});
