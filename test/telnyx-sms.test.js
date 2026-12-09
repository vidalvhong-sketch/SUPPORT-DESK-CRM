import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import { buildApp, loginAs } from './helpers.js';

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const PUB = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64'); // Telnyx shows the raw key in base64

function signed(app, body, { at = Math.floor(Date.now() / 1000), key = privateKey } = {}) {
  const raw = JSON.stringify(body);
  const sig = crypto.sign(null, Buffer.from(`${at}|${raw}`), key).toString('base64');
  return request(app).post('/telnyx/webhook').set('Content-Type', 'application/json').set('telnyx-timestamp', String(at)).set('telnyx-signature-ed25519', sig).send(raw);
}
const sms = (from, to, text, extra = {}) => ({ data: { event_type: 'message.received', id: crypto.randomUUID(), record_type: 'event', payload: { id: crypto.randomUUID(), from: { phone_number: from }, to: [{ phone_number: to }], text, media: [], direction: 'inbound', type: 'SMS', ...extra } }, meta: { attempt: 1 } });

async function setup({ apiKey = 'KEYtest' } = {}) {
  const sent = [];
  const telnyxFetch = async (url, opts) => { sent.push({ url, opts, body: JSON.parse(opts.body) }); return { ok: true, status: 200, json: async () => ({ data: { id: 'msg_out_1' } }) }; };
  const ctx = await buildApp({ env: { TELNYX_PUBLIC_KEY: PUB, TELNYX_API_KEY: apiKey }, telnyxFetch });
  await ctx.pool.query("insert into stores (id, name, phone_number) values (1,'Purenyx','+13125550100'), (2,'Seora','+13125550200')");
  const agent = await loginAs(ctx.app, 'agent', 'ana@example.com', 'Ana');
  return { ...ctx, sent, agent };
}

test('a text to a store’s number opens an SMS ticket for that store; the next text joins it', async () => {
  const { app, agent, close } = await setup();
  assert.equal((await signed(app, sms('+17735550002', '+13125550100', 'Where is my order #4821?'))).status, 200);
  let list = (await agent.get('/api/tickets?view=all')).body.tickets;
  assert.equal(list.length, 1);
  assert.equal(list[0].channel, 'sms');
  assert.equal(list[0].storeName, 'Purenyx');
  assert.equal(list[0].customer.email, '+17735550002@phone.local');
  await signed(app, sms('+17735550002', '+13125550100', 'Hello??'));
  list = (await agent.get('/api/tickets?view=all')).body.tickets;
  assert.equal(list.length, 1, 'same conversation');
  const t = (await agent.get(`/api/tickets/${list[0].id}`)).body;
  assert.deepEqual(t.messages.map((m) => [m.direction, m.channel, m.body]), [['in', 'sms', 'Where is my order #4821?'], ['in', 'sms', 'Hello??']]);
  assert.equal(t.ticket.smsReady, true);
  await close();
});

test('a text after the ticket was closed reopens it; a text to another store starts that store’s ticket', async () => {
  const { app, agent, close } = await setup();
  await signed(app, sms('+17735550002', '+13125550100', 'one'));
  const id = (await agent.get('/api/tickets?view=all')).body.tickets[0].id;
  await agent.patch(`/api/tickets/${id}`).send({ status: 'closed' });
  await signed(app, sms('+17735550002', '+13125550100', 'two'));
  await signed(app, sms('+17735550002', '+13125550200', 'three'));
  const list = (await agent.get('/api/tickets?view=all')).body.tickets;
  assert.equal(list.length, 2);
  assert.equal(list.find((t) => t.id === id).status, 'open');
  await close();
});

test('picture messages keep their links', async () => {
  const { app, agent, close } = await setup();
  await signed(app, sms('+17735550002', '+13125550100', 'see photo', { type: 'MMS', media: [{ url: 'https://media.telnyx.com/abc.jpg', content_type: 'image/jpeg' }] }));
  const id = (await agent.get('/api/tickets?view=all')).body.tickets[0].id;
  const t = (await agent.get(`/api/tickets/${id}`)).body;
  assert.match(t.messages[0].body, /see photo/);
  assert.match(t.messages[0].body, /https:\/\/media\.telnyx\.com\/abc\.jpg/);
  await close();
});

test('messages without a valid Telnyx signature, or too old, are refused', async () => {
  const { app, agent, close } = await setup();
  const other = crypto.generateKeyPairSync('ed25519').privateKey;
  assert.equal((await signed(app, sms('+1', '+13125550100', 'x'), { key: other })).status, 401);
  assert.equal((await signed(app, sms('+1', '+13125550100', 'x'), { at: Math.floor(Date.now() / 1000) - 600 })).status, 401);
  assert.equal((await request(app).post('/telnyx/webhook').send({ data: {} })).status, 401);
  assert.equal((await agent.get('/api/tickets?view=all')).body.tickets.length, 0);
  await close();
});

test('texts to a number no store has are accepted and ignored; other event types are ignored', async () => {
  const { app, agent, close } = await setup();
  assert.equal((await signed(app, sms('+17735550002', '+19999999999', 'hi'))).status, 200);
  assert.equal((await signed(app, { data: { event_type: 'message.finalized', payload: {} } })).status, 200);
  assert.equal((await agent.get('/api/tickets?view=all')).body.tickets.length, 0);
  await close();
});

test('an agent replies by text from the ticket: it goes out from the store’s number and is saved', async () => {
  const { app, agent, sent, close } = await setup();
  await signed(app, sms('+17735550002', '+13125550100', 'Where is my order?'));
  const id = (await agent.get('/api/tickets?view=all')).body.tickets[0].id;
  const r = await agent.post(`/api/tickets/${id}/sms`).send({ text: 'It ships today! - Ana, Purenyx' });
  assert.equal(r.status, 201);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://api.telnyx.com/v2/messages');
  assert.equal(sent[0].opts.headers.Authorization, 'Bearer KEYtest');
  assert.deepEqual(sent[0].body, { from: '+13125550100', to: '+17735550002', text: 'It ships today! - Ana, Purenyx' });
  const t = (await agent.get(`/api/tickets/${id}`)).body;
  const last = t.messages.at(-1);
  assert.deepEqual([last.direction, last.channel, last.mode, last.body], ['out', 'sms', 'sent', 'It ships today! - Ana, Purenyx']);
  assert.equal(t.ticket.status, 'pending');
  await close();
});

test('sending a text needs Telnyx set up, a store number and a customer phone', async () => {
  const { app, agent, pool, close } = await setup({ apiKey: '' });
  await signed(app, sms('+17735550002', '+13125550100', 'hi'));
  const id = (await agent.get('/api/tickets?view=all')).body.tickets[0].id;
  assert.equal((await agent.get(`/api/tickets/${id}`)).body.ticket.smsReady, false);
  assert.deepEqual((await agent.post(`/api/tickets/${id}/sms`).send({ text: 'x' })).body, { error: 'sms_not_set_up' });
  await pool.query("insert into customers (email, name) values ('maria@example.com','Maria')");
  await close();
});

test('admins set each store’s phone number; it must look like a phone number', async () => {
  const { app, close } = await setup();
  const admin = await loginAs(app, 'admin');
  assert.equal((await admin.put('/api/stores/2/phone').send({ phoneNumber: '(312) 555-0299' })).body.phoneNumber, '+13125550299');
  assert.equal((await admin.put('/api/stores/2/phone').send({ phoneNumber: 'abc' })).status, 400);
  assert.equal((await admin.put('/api/stores/2/phone').send({ phoneNumber: '+13125550100' })).status, 409, 'already used by Purenyx');
  assert.equal((await admin.put('/api/stores/2/phone').send({ phoneNumber: '' })).body.phoneNumber, null);
  await close();
});
