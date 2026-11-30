import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { buildApp, loginAs } from './helpers.js';

async function setup({ inbox = true, mode = 'live' } = {}) {
  const sent = [];
  const mail = { smtpSend: async (ib, raw) => { sent.push(String(raw)); } };
  const ctx = await buildApp({ mail, env: { SEND_MODE: mode } });
  await ctx.pool.query("insert into stores (id, name, signature) values (1, 'Purenyx', 'Purenyx Care Team')");
  if (inbox) await ctx.pool.query("insert into inboxes (store_id, provider, address, smtp_host, smtp_port, username, password_enc) values (1, 'forward', 'support@purenyx.co', 'smtp.x', 465, 'u', 'p')");
  const agent = await loginAs(ctx.app, 'agent', 'ana@example.com', 'Ana');
  return { ...ctx, agent, sent };
}
const EMAIL = { channel: 'email', storeId: 1, customerName: 'Maria Santos', contact: 'Maria@Example.com', subject: 'Your replacement is on the way', text: 'Hi Maria, we shipped a new bottle today.' };

test('an agent starts a new email ticket and the email goes out from the store', async () => {
  const { agent, pool, sent, close } = await setup();
  const r = await agent.post('/api/tickets').send(EMAIL);
  assert.equal(r.status, 201);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^From: support@purenyx\.co/m);
  assert.match(sent[0], /^To: maria@example\.com/m);
  assert.match(sent[0], /^Subject: Your replacement is on the way/m);
  assert.match(sent[0], /Purenyx Care Team/);
  const t = (await pool.query("select t.channel, t.status, t.assignee_id, c.email, c.name from tickets t join customers c on c.id=t.customer_id where t.id=$1", [r.body.id])).rows[0];
  assert.deepEqual({ ...t, assignee_id: !!t.assignee_id }, { channel: 'email', status: 'pending', assignee_id: true, email: 'maria@example.com', name: 'Maria Santos' });
  const m = (await pool.query('select direction, mode, rfc_message_id from messages where ticket_id=$1', [r.body.id])).rows;
  assert.equal(m.length, 1);
  assert.equal(m[0].direction, 'out');
  assert.equal(m[0].mode, 'sent');
  assert.ok(m[0].rfc_message_id, 'so the customer reply threads into this ticket');
  await close();
});

test('in test mode the new email is saved as a draft only', async () => {
  const { agent, pool, sent, close } = await setup({ mode: 'draft' });
  const r = await agent.post('/api/tickets').send(EMAIL);
  assert.equal(r.status, 201);
  assert.equal(sent.length, 0);
  assert.equal((await pool.query('select mode from messages where ticket_id=$1', [r.body.id])).rows[0].mode, 'draft');
  await close();
});

test('a new email needs a real email address and a connected inbox', async () => {
  let ctx = await setup();
  const bad = await ctx.agent.post('/api/tickets').send({ ...EMAIL, contact: '+1 555 0100' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.field, 'contact');
  assert.equal((await ctx.agent.post('/api/tickets').send({ ...EMAIL, subject: ' ' })).body.field, 'subject');
  await ctx.close();
  ctx = await setup({ inbox: false });
  const r = await ctx.agent.post('/api/tickets').send(EMAIL);
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'no_inbox');
  assert.equal((await ctx.pool.query('select count(*)::int n from tickets')).rows[0].n, 0, 'no half-made ticket left behind');
  await ctx.close();
});

test('if sending fails, no ticket is left behind', async () => {
  const ctx = await buildApp({ mail: { smtpSend: async () => { throw new Error('535 auth'); } }, env: { SEND_MODE: 'live' } });
  await ctx.pool.query("insert into stores (id, name) values (1, 'Purenyx')");
  await ctx.pool.query("insert into inboxes (store_id, provider, address, smtp_host, smtp_port, username, password_enc) values (1, 'forward', 'support@purenyx.co', 'smtp.x', 465, 'u', 'p')");
  const agent = await loginAs(ctx.app, 'agent');
  const r = await agent.post('/api/tickets').send(EMAIL);
  assert.equal(r.status, 502);
  assert.equal(r.body.error, 'send_failed');
  assert.equal((await ctx.pool.query('select count(*)::int n from tickets')).rows[0].n, 0);
  await ctx.close();
});

test('logging a call still works as before', async () => {
  const { agent, close } = await setup();
  const r = await agent.post('/api/tickets').send({ channel: 'call', direction: 'in', storeId: 1, customerName: 'John', contact: '+1 555 0100', subject: 'Missing package', text: 'Called about it' });
  assert.equal(r.status, 201);
  await close();
});

test('app files are re-checked by the browser so updates show up', async () => {
  const { app, close } = await setup();
  for (const path of ['/js/app.js', '/css/app.css', '/']) {
    const r = await request(app).get(path);
    assert.match(r.headers['cache-control'] || '', /no-cache/, path);
  }
  await close();
});
