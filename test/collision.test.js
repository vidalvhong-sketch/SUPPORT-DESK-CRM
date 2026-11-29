import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp, loginAs } from './helpers.js';
import { ingestMessage } from '../src/mail/ingest.js';

async function setup() {
  const sent = [];
  const mail = { testSmtp: async () => {}, smtpSend: async (inbox, raw) => { sent.push(String(raw)); } };
  const ctx = await buildApp({ mail, env: { SEND_MODE: 'live' } });
  const ana = await loginAs(ctx.app, 'agent', 'ana@example.com', 'Ana');
  const ben = await loginAs(ctx.app, 'agent', 'ben@example.com', 'Ben');
  const obs = await loginAs(ctx.app, 'observer', 'tyler@example.com', 'Tyler');
  await ctx.pool.query("insert into stores (id, name) values (1, 'Purenyx')");
  await ctx.pool.query("insert into inboxes (store_id, provider, address, smtp_host, smtp_port, username, password_enc) values (1, 'forward', 'support@purenyx.co', 'smtp.x', 465, 'u', 'p')");
  const { ticketId } = await ingestMessage(ctx.pool, { clientId: 1, storeId: 1, direction: 'in', rfcMessageId: '<c1@x>', from: { email: 'maria@example.com', name: 'Maria' },
    to: 'support@purenyx.co', subject: 'Where is my order?', text: 'Hi', date: new Date() });
  return { ...ctx, ana, ben, obs, ticketId, sent };
}

test('agents see who else has the ticket open, but not themselves', async () => {
  const { ana, ben, ticketId, close } = await setup();
  const first = await ana.post(`/api/tickets/${ticketId}/presence`).send({ typing: false });
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.others, []);
  const second = await ben.post(`/api/tickets/${ticketId}/presence`).send({ typing: false });
  assert.deepEqual(second.body.others, [{ name: 'Ana', typing: false }]);
  await close();
});

test('typing is reported to the others', async () => {
  const { ana, ben, ticketId, close } = await setup();
  await ana.post(`/api/tickets/${ticketId}/presence`).send({ typing: true });
  const r = await ben.post(`/api/tickets/${ticketId}/presence`).send({});
  assert.deepEqual(r.body.others, [{ name: 'Ana', typing: true }]);
  await close();
});

test('someone who left more than 30 seconds ago no longer shows', async () => {
  const { ana, ben, pool, ticketId, close } = await setup();
  await ana.post(`/api/tickets/${ticketId}/presence`).send({});
  await pool.query("update ticket_presence set seen_at = now() - interval '31 seconds'");
  assert.deepEqual((await ben.post(`/api/tickets/${ticketId}/presence`).send({})).body.others, []);
  await close();
});

test('leaving a ticket removes you straight away', async () => {
  const { ana, ben, ticketId, close } = await setup();
  await ana.post(`/api/tickets/${ticketId}/presence`).send({});
  assert.equal((await ana.delete(`/api/tickets/${ticketId}/presence`)).status, 204);
  assert.deepEqual((await ben.post(`/api/tickets/${ticketId}/presence`).send({})).body.others, []);
  await close();
});

test('the ticket list shows who is viewing each ticket', async () => {
  const { ana, ben, ticketId, close } = await setup();
  await ana.post(`/api/tickets/${ticketId}/presence`).send({ typing: true });
  const list = (await ben.get('/api/tickets?view=all')).body.tickets;
  assert.deepEqual(list.find((t) => t.id === ticketId).viewers, [{ name: 'Ana', typing: true }]);
  const own = (await ana.get('/api/tickets?view=all')).body.tickets;
  assert.deepEqual(own.find((t) => t.id === ticketId).viewers, []);
  await close();
});

test('presence on a ticket that does not exist is 404', async () => {
  const { ana, close } = await setup();
  assert.equal((await ana.post('/api/tickets/99999/presence').send({})).status, 404);
  await close();
});

test('a reply is held back if a teammate replied after you opened the ticket', async () => {
  const { ana, ben, ticketId, sent, close } = await setup();
  const seen = (await ana.get(`/api/tickets/${ticketId}`)).body.messages.at(-1).id;
  assert.equal((await ben.post(`/api/tickets/${ticketId}/reply`).send({ body: 'Ben here, on it!', seenMessageId: seen })).status, 200);

  const blocked = await ana.post(`/api/tickets/${ticketId}/reply`).send({ body: 'Ana here, on it!', seenMessageId: seen });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error, 'collision');
  assert.equal(blocked.body.by, 'Ben');
  assert.ok(blocked.body.at);
  assert.equal(sent.length, 1);

  const forced = await ana.post(`/api/tickets/${ticketId}/reply`).send({ body: 'Adding one detail.', seenMessageId: seen, force: true });
  assert.equal(forced.status, 200);
  assert.equal(sent.length, 2);
  await close();
});

test('a new customer message since opening is not a collision', async () => {
  const { ana, pool, ticketId, close } = await setup();
  const seen = (await ana.get(`/api/tickets/${ticketId}`)).body.messages.at(-1).id;
  await ingestMessage(pool, { clientId: 1, storeId: 1, direction: 'in', rfcMessageId: '<c2@x>', inReplyTo: '<c1@x>', from: { email: 'maria@example.com', name: 'Maria' },
    to: 'support@purenyx.co', subject: 'Re: Where is my order?', text: 'Any update?', date: new Date() });
  assert.equal((await ana.post(`/api/tickets/${ticketId}/reply`).send({ body: 'Yes!', seenMessageId: seen })).status, 200);
  await close();
});

test('observers can see who is working a ticket without showing up themselves', async () => {
  const { ana, obs, ticketId, close } = await setup();
  await ana.post(`/api/tickets/${ticketId}/presence`).send({});
  const r = await obs.get(`/api/tickets/${ticketId}/presence`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.others, [{ name: 'Ana', typing: false }]);
  await close();
});
