import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { buildApp, loginAs } from './helpers.js';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

test('public branding has defaults', async () => {
  const { app, close } = await buildApp();
  const res = await request(app).get('/api/branding');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { companyName: 'Support Desk', accent: '#0B6E64', businessType: 'ecommerce', replyQa: true, requireTwoFactor: false, csatEnabled: false, csatDelayMinutes: 60, hasLogo: false, hasBackground: false });
  await close();
});

test('admin renames company', async () => {
  const { app, close } = await buildApp();
  const admin = await loginAs(app, 'admin');
  const res = await admin.put('/api/branding').field('companyName', '  Purenyx Support ').field('accent', '#1D4ED8');
  assert.equal(res.status, 200);
  const pub = await request(app).get('/api/branding');
  assert.equal(pub.body.companyName, 'Purenyx Support');
  assert.equal(pub.body.accent, '#1D4ED8');
  await close();
});

test('name over 80 chars rejected', async () => {
  const { app, close } = await buildApp();
  const admin = await loginAs(app, 'admin');
  const res = await admin.put('/api/branding').field('companyName', 'x'.repeat(81));
  assert.equal(res.status, 400);
  assert.deepEqual(res.body, { error: 'invalid', field: 'companyName' });
  await close();
});

test('svg logo rejected', async () => {
  const { app, close } = await buildApp();
  const admin = await loginAs(app, 'admin');
  const res = await admin.put('/api/branding').attach('logo', Buffer.from('<svg/>'), { filename: 'l.svg', contentType: 'image/svg+xml' });
  assert.equal(res.status, 400);
  assert.deepEqual(res.body, { error: 'invalid', field: 'logo' });
  await close();
});

test('uploaded background served with its type', async () => {
  const { app, close } = await buildApp();
  const admin = await loginAs(app, 'admin');
  const up = await admin.put('/api/branding').attach('background', PNG, { filename: 'bg.png', contentType: 'image/png' });
  assert.equal(up.status, 200);
  const res = await request(app).get('/api/branding/background');
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'image/png');
  assert.ok(Buffer.compare(res.body, PNG) === 0);
  assert.equal((await request(app).get('/api/branding')).body.hasBackground, true);
  assert.equal((await request(app).get('/api/branding/logo')).status, 404);
  await close();
});

test('agent cannot change branding', async () => {
  const { app, close } = await buildApp();
  const agent = await loginAs(app, 'agent');
  const res = await agent.put('/api/branding').field('companyName', 'Hacked');
  assert.equal(res.status, 403);
  await close();
});

test('observer can save own theme coffee and text large', async () => {
  const { app, close } = await buildApp();
  const obs = await loginAs(app, 'observer');
  const res = await obs.put('/api/me/prefs').send({ theme: 'coffee', textSize: 'large' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { theme: 'coffee', textSize: 'large' });
  const me = await obs.get('/auth/me');
  assert.equal(me.body.theme, 'coffee');
  assert.equal(me.body.textSize, 'large');
  await close();
});

test('invalid theme rejected', async () => {
  const { app, close } = await buildApp();
  const agent = await loginAs(app, 'agent');
  const res = await agent.put('/api/me/prefs').send({ theme: 'neon', textSize: 'normal' });
  assert.equal(res.status, 400);
  await close();
});

test('admin manages users and cannot remove last admin', async () => {
  const { app, close } = await buildApp();
  const admin = await loginAs(app, 'admin');
  const add = await admin.post('/api/users').send({ email: 'Ben@Example.com', name: 'Ben', role: 'agent', approved: true });
  assert.equal(add.status, 201);
  const list = await admin.get('/api/users');
  assert.ok(list.body.users.some((u) => u.email === 'Ben@Example.com' && u.role === 'agent'));
  const demote = await admin.patch(`/api/users/${admin.userId}`).send({ role: 'agent' });
  assert.equal(demote.status, 409);
  assert.deepEqual(demote.body, { error: 'last_admin' });
  const agent = await loginAs(app, 'agent');
  assert.equal((await agent.get('/api/users')).status, 403);
  await close();
});

test('business type: e-commerce by default, admin can switch to general, bad values rejected', async () => {
  const { app, close } = await buildApp();
  assert.equal((await request(app).get('/api/branding')).body.businessType, 'ecommerce');
  const admin = await loginAs(app, 'admin');
  assert.equal((await admin.put('/api/branding').field('businessType', 'general')).status, 200);
  assert.equal((await request(app).get('/api/branding')).body.businessType, 'general');
  const bad = await admin.put('/api/branding').field('businessType', 'retail');
  assert.equal(bad.status, 400);
  assert.equal(bad.body.field, 'businessType');
  const agent = await loginAs(app, 'agent');
  assert.equal((await agent.put('/api/branding').field('businessType', 'ecommerce')).status, 403);
  await close();
});

test('each person has their own theme and text size; changing yours does not change anyone else', async () => {
  const { app, close } = await buildApp();
  const ana = await loginAs(app, 'agent', 'ana@example.com');
  const ben = await loginAs(app, 'agent', 'ben@example.com');
  const boss = await loginAs(app, 'admin', 'boss@example.com');
  assert.equal((await ana.put('/api/me/prefs').send({ theme: 'dark', textSize: 'large' })).status, 200);
  assert.equal((await boss.put('/api/me/prefs').send({ theme: 'coffee', textSize: 'small' })).status, 200);
  const me = async (a) => { const b = (await a.get('/auth/me')).body; return [b.theme, b.textSize]; };
  assert.deepEqual(await me(ana), ['dark', 'large']);
  assert.deepEqual(await me(boss), ['coffee', 'small']);
  assert.deepEqual(await me(ben), ['light', 'normal'], 'untouched by the others');
  await close();
});
