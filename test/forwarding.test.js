import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { buildApp, loginAs } from './helpers.js';
import { syncAllInboxes } from '../src/mail/poller.js';
import { sendReply } from '../src/mail/send.js';

const ENV = { INBOUND_DOMAIN: 'desk.example.com', INBOUND_SECRET: 'inbound-secret-123' };
const RAW = (id, extra = '') => `${id ? `Message-ID: <${id}@mail.example.com>\r\n` : ''}From: Maria Santos <maria@example.com>\r\nTo: support@purenyx.co\r\nSubject: Where is my order?\r\nDate: Tue, 01 Dec 2026 10:00:00 +0000\r\n${extra}\r\nHi, my order has not arrived.\r\n`;

async function setup(over = {}) {
  const ctx = await buildApp({ env: { ...ENV, ...(over.env || {}) }, mail: over.mail });
  const admin = await loginAs(ctx.app, 'admin');
  const a = await admin.post('/api/stores').send({ name: 'Purenyx' });
  const b = await admin.post('/api/stores').send({ name: 'Purenyx' });
  const stores = (await admin.get('/api/stores')).body.stores;
  return { ...ctx, admin, storeA: stores.find((s) => s.id === a.body.id), storeB: stores.find((s) => s.id === b.body.id) };
}
const post = (app, to, raw, secret = ENV.INBOUND_SECRET) => request(app).post('/inbound/email')
  .set('Content-Type', 'message/rfc822').set('X-Inbound-Secret', secret).set('X-Envelope-To', to).send(raw);

test('every store gets its own forwarding address on the inbound domain', async () => {
  const { storeA, storeB, close } = await setup();
  assert.match(storeA.forwardAddress, /^purenyx-[a-z0-9]{6}@desk\.example\.com$/);
  assert.match(storeB.forwardAddress, /@desk\.example\.com$/);
  assert.notEqual(storeA.forwardAddress, storeB.forwardAddress);
  await close();
});

test('without INBOUND_DOMAIN the address is not shown and inbound is switched off', async () => {
  const { app, close } = await buildApp();
  const admin = await loginAs(app, 'admin');
  await admin.post('/api/stores').send({ name: 'Purenyx' });
  assert.equal((await admin.get('/api/stores')).body.stores[0].forwardAddress, null);
  assert.equal((await post(app, 'x@desk.example.com', RAW('a1'))).status, 503);
  await close();
});

test('inbound rejects a missing or wrong secret', async () => {
  const { app, storeA, close } = await setup();
  assert.equal((await post(app, storeA.forwardAddress, RAW('a1'), 'wrong')).status, 401);
  assert.equal((await request(app).post('/inbound/email').set('X-Envelope-To', storeA.forwardAddress).send(RAW('a1'))).status, 401);
  await close();
});

test('a forwarded email becomes a ticket on the right store, once', async () => {
  const { app, pool, storeA, storeB, close } = await setup();
  const r = await post(app, storeB.forwardAddress.toUpperCase(), RAW('m1'));
  assert.equal(r.status, 200);
  assert.ok(r.body.ticketId);
  const t = (await pool.query('select t.store_id, t.subject, c.email from tickets t join customers c on c.id=t.customer_id where t.id=$1', [r.body.ticketId])).rows[0];
  assert.deepEqual(t, { store_id: storeB.id, subject: 'Where is my order?', email: 'maria@example.com' });
  const again = await post(app, storeB.forwardAddress, RAW('m1'));
  assert.equal(again.status, 200);
  assert.equal(again.body.duplicate, true);
  assert.equal((await pool.query('select count(*)::int n from tickets')).rows[0].n, 1);
  assert.notEqual(storeA.id, storeB.id);
  await close();
});

test('a follow-up email threads into the same ticket', async () => {
  const { app, storeA, close } = await setup();
  const first = await post(app, storeA.forwardAddress, RAW('m1'));
  const second = await post(app, storeA.forwardAddress, RAW('m2', 'In-Reply-To: <m1@mail.example.com>\r\nReferences: <m1@mail.example.com>\r\n'));
  assert.equal(second.body.ticketId, first.body.ticketId);
  await close();
});

test('an email with no Message-ID still imports, and a resend is a duplicate', async () => {
  const { app, pool, storeA, close } = await setup();
  assert.equal((await post(app, storeA.forwardAddress, RAW(null))).status, 200);
  assert.equal((await post(app, storeA.forwardAddress, RAW(null))).body.duplicate, true);
  assert.equal((await pool.query('select count(*)::int n from messages')).rows[0].n, 1);
  await close();
});

test('an unknown forwarding address is refused so the sender gets a bounce', async () => {
  const { app, close } = await setup();
  assert.equal((await post(app, 'nobody-abc123@desk.example.com', RAW('m1'))).status, 404);
  await close();
});

test('inbound is refused while the service is read-only', async () => {
  const { app, pool, close } = await buildApp({ env: { ...ENV, SERVICE_READ_ONLY: 'true' } });
  await pool.query("insert into stores (name, inbound_key) values ('Purenyx', 'purenyx-abc123')");
  assert.equal((await post(app, 'purenyx-abc123@desk.example.com', RAW('m1'))).status, 423);
  assert.equal((await pool.query('select count(*)::int n from tickets')).rows[0].n, 0);
  await close();
});

const smtpBody = (storeId) => ({ storeId, address: 'support@purenyx.co', smtpHost: 'smtp.gmail.com', smtpPort: 465, username: 'support@purenyx.co', password: 'app-pass-9' });

test('reply settings are saved only after the SMTP login works, and the password is never returned', async () => {
  let fail = true;
  const mail = { testSmtp: async () => { if (fail) throw new Error('535 auth'); } };
  const { admin, pool, storeA, close } = await setup({ mail });
  const bad = await admin.post('/api/inboxes/forward').send(smtpBody(storeA.id));
  assert.equal(bad.status, 400);
  assert.deepEqual(bad.body, { error: 'login_failed' });
  fail = false;
  assert.equal((await admin.post('/api/inboxes/forward').send(smtpBody(storeA.id))).status, 201);
  const list = (await admin.get('/api/inboxes')).body;
  assert.equal(list.inboxes[0].provider, 'forward');
  assert.equal(list.inboxes[0].address, 'support@purenyx.co');
  assert.ok(!JSON.stringify(list).includes('app-pass-9'));
  assert.equal((await pool.query("select count(*)::int n from inboxes where provider='forward'")).rows[0].n, 1);
  await close();
});

test('the mail poller skips forwarding stores', async () => {
  const fetched = [];
  const mail = { testSmtp: async () => {}, fetch: async (inbox) => { fetched.push(inbox.provider); return { messages: [], cursor: null }; } };
  const { admin, pool, storeA, close } = await setup({ mail });
  await admin.post('/api/inboxes/forward').send(smtpBody(storeA.id));
  await syncAllInboxes({ pool, mail });
  assert.deepEqual(fetched, []);
  await close();
});

test('replies on a forwarding store: draft mode stays in the desk, live mode sends by SMTP from the store address', async () => {
  const sent = [];
  const mail = { testSmtp: async () => {}, smtpSend: async (inbox, raw) => { sent.push({ inbox, raw: String(raw) }); } };
  const { app, admin, pool, storeA, close } = await setup({ mail });
  await admin.post('/api/inboxes/forward').send(smtpBody(storeA.id));
  const { ticketId } = (await post(app, storeA.forwardAddress, RAW('m1'))).body;
  const userId = (await pool.query('select id from users limit 1')).rows[0].id;

  const draft = await sendReply({ pool, mail, env: { SEND_MODE: 'draft' } }, { ticketId, userId, body: 'On its way!' });
  assert.equal(draft.mode, 'draft');
  assert.equal(sent.length, 0);

  const live = await sendReply({ pool, mail, env: { SEND_MODE: 'live' } }, { ticketId, userId, body: 'Tracking: 1Z999' });
  assert.equal(live.mode, 'sent');
  assert.equal(sent.length, 1);
  assert.match(sent[0].raw, /^From: support@purenyx\.co/m);
  assert.match(sent[0].raw, /^In-Reply-To: <m1@mail\.example\.com>/m);
  await close();
});
