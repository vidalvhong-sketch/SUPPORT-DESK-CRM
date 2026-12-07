import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { buildApp, loginAs, fakeGoogle } from './helpers.js';

const google = fakeGoogle({ good: { email: 'ana@example.com', name: 'Ana' } });
async function setup() {
  const ctx = await buildApp({ google });
  await ctx.pool.query("insert into users (email, name, role, approved) values ('ana@example.com','Ana','agent',true)");
  return ctx;
}

test('2FA is off by default: Google sign-in alone opens the desk', async () => {
  const { app, close } = await setup();
  const a = request.agent(app);
  const res = await a.post('/auth/google').send({ credential: 'good' });
  assert.deepEqual(res.body, { needs2fa: false });
  assert.equal((await a.get('/api/tickets')).status, 200);
  const me = await a.get('/auth/me');
  assert.equal(me.body.twoFactorOk, true);
  assert.equal(me.body.twoFactorRequired, false);
  await close();
});

test('when an admin turns 2FA on, Google sign-in needs the code again', async () => {
  const { app, close } = await setup();
  const admin = await loginAs(app, 'admin');
  const s = await admin.put('/api/branding').field('requireTwoFactor', 'true');
  assert.equal(s.status, 200);
  assert.equal((await admin.get('/api/branding')).body.requireTwoFactor, true);
  const a = request.agent(app);
  const res = await a.post('/auth/google').send({ credential: 'good' });
  assert.deepEqual(res.body, { needs2fa: true, enrolled: false });
  assert.equal((await a.get('/api/tickets')).status, 401);
  await close();
});

test('only admins can change the 2FA setting', async () => {
  const { app, close } = await setup();
  const agent = await loginAs(app, 'agent');
  assert.equal((await agent.put('/api/branding').field('requireTwoFactor', 'true')).status, 403);
  await close();
});
