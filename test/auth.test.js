import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { buildApp, loginAs, fakeGoogle } from './helpers.js';

const google = fakeGoogle({ good: { email: 'Ana@Example.com', name: 'Ana' }, stranger: { email: 'x@evil.com', name: 'X' } });

async function setup(env) {
  const ctx = await buildApp({ google, env });
  await ctx.pool.query("insert into users (email, name, role, approved) values ('ana@example.com','Ana','agent',true)");
  await ctx.pool.query('update branding set require_2fa=true');
  return ctx;
}

test('approved email gets a pending-2fa session', async () => {
  const { app, close } = await setup();
  const agent = request.agent(app);
  const res = await agent.post('/auth/google').send({ credential: 'good' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { needs2fa: true, enrolled: false });
  const me = await agent.get('/auth/me');
  assert.equal(me.body.twoFactorOk, false);
  await close();
});

test('unapproved email gets 403 not_approved', async () => {
  const { app, close } = await setup();
  const res = await request(app).post('/auth/google').send({ credential: 'stranger' });
  assert.equal(res.status, 403);
  assert.deepEqual(res.body, { error: 'not_approved' });
  await close();
});

test('email match is case-insensitive', async () => {
  const { app, close } = await setup();
  const res = await request(app).post('/auth/google').send({ credential: 'good' });
  assert.equal(res.status, 200);
  await close();
});

test('api routes return 401 before 2fa', async () => {
  const { app, close } = await setup();
  const agent = request.agent(app);
  await agent.post('/auth/google').send({ credential: 'good' });
  const res = await agent.get('/api/tickets');
  assert.equal(res.status, 401);
  assert.deepEqual(res.body, { error: 'auth' });
  await close();
});

test('observer cannot write', async () => {
  const { app, close } = await setup();
  const obs = await loginAs(app, 'observer');
  const res = await obs.patch('/api/tickets/1').send({ status: 'closed' });
  assert.equal(res.status, 403);
  assert.deepEqual(res.body, { error: 'forbidden' });
  await close();
});

test('read-only mode blocks writes but not reads', async () => {
  const { app, close } = await setup({ SERVICE_READ_ONLY: 'true' });
  const admin = await loginAs(app, 'admin');
  const w = await admin.patch('/api/tickets/1').send({ status: 'closed' });
  assert.equal(w.status, 423);
  assert.deepEqual(w.body, { error: 'read_only' });
  const r = await admin.get('/auth/me');
  assert.equal(r.status, 200);
  await close();
});

test('sign-in is audited', async () => {
  const { app, pool, close } = await setup();
  await request(app).post('/auth/google').send({ credential: 'good' });
  const { rows } = await pool.query("select action from audit_log");
  assert.deepEqual(rows.map((r) => r.action), ['login']);
  await close();
});
