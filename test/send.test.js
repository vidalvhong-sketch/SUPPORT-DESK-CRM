import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simpleParser } from 'mailparser';
import { buildApp, loginAs } from './helpers.js';
import { ingestMessage } from '../src/mail/ingest.js';

function stubMail() {
  const calls = { gmailSend: [], smtpSend: [], imapAppendDraft: [] };
  return {
    calls,
    gmailSend: async (inbox, raw, opts) => { calls.gmailSend.push({ inbox, raw, opts }); return { id: 'gm-' + calls.gmailSend.length }; },
    smtpSend: async (inbox, raw) => { calls.smtpSend.push({ inbox, raw }); return { id: null }; },
    imapAppendDraft: async (inbox, raw) => { calls.imapAppendDraft.push({ inbox, raw }); return { id: null }; },
  };
}

async function setup({ provider = 'google', env = {} } = {}) {
  const mail = stubMail();
  const ctx = await buildApp({ mail, env });
  const { pool } = ctx;
  await pool.query("insert into stores (id, name, shop_domain, signature) values (1,'Purenyx','purenyx.myshopify.com','— Purenyx Support')");
  await pool.query("insert into inboxes (store_id, provider, address) values (1,$1,'support@purenyx.co')", [provider]);
  const r = await ingestMessage(pool, { clientId: 1, storeId: 1, direction: 'in', providerThreadId: 'th-9', providerMessageId: 'g1', rfcMessageId: '<cust1@mail.com>',
    from: { email: 'maria@example.com', name: 'Maria' }, to: 'support@purenyx.co', subject: 'Where is my order?', text: 'Hi', date: new Date('2026-12-01T10:00:00Z') });
  const agent = await loginAs(ctx.app, 'agent');
  return { ...ctx, mail, agent, ticketId: r.ticketId };
}

test('draft mode never calls send', async () => {
  const { agent, mail, ticketId, pool, close } = await setup();
  const res = await agent.post(`/api/tickets/${ticketId}/reply`).send({ body: 'On its way!' });
  assert.equal(res.status, 200);
  assert.equal(res.body.mode, 'draft');
  assert.equal(mail.calls.gmailSend.length, 1);
  assert.equal(mail.calls.gmailSend[0].opts.asDraft, true);
  const { rows } = await pool.query("select direction, mode from messages where direction='out'");
  assert.deepEqual(rows, [{ direction: 'out', mode: 'draft' }]);
  await close();
});

test('live mode sends on gmail with thread id', async () => {
  const { agent, mail, ticketId, close } = await setup({ env: { SEND_MODE: 'live' } });
  const res = await agent.post(`/api/tickets/${ticketId}/reply`).send({ body: 'On its way!' });
  assert.equal(res.body.mode, 'sent');
  assert.deepEqual(mail.calls.gmailSend[0].opts, { threadId: 'th-9', asDraft: false });
  await close();
});

test('imap inbox sends via smtp in live mode and appends draft in draft mode', async () => {
  const live = await setup({ provider: 'imap', env: { SEND_MODE: 'live' } });
  await live.agent.post(`/api/tickets/${live.ticketId}/reply`).send({ body: 'x' });
  assert.equal(live.mail.calls.smtpSend.length, 1);
  assert.equal(live.mail.calls.imapAppendDraft.length, 0);
  await live.close();
  const draft = await setup({ provider: 'imap' });
  await draft.agent.post(`/api/tickets/${draft.ticketId}/reply`).send({ body: 'x' });
  assert.equal(draft.mail.calls.smtpSend.length, 0);
  assert.equal(draft.mail.calls.imapAppendDraft.length, 1);
  await draft.close();
});

test('reply headers thread to last inbound and signature appended', async () => {
  const { agent, mail, ticketId, close } = await setup();
  await agent.post(`/api/tickets/${ticketId}/reply`).send({ body: 'On its way!' });
  const m = await simpleParser(mail.calls.gmailSend[0].raw);
  assert.equal(m.inReplyTo, '<cust1@mail.com>');
  assert.equal(m.subject, 'Re: Where is my order?');
  assert.equal(m.from.value[0].address, 'support@purenyx.co');
  assert.equal(m.to.value[0].address, 'maria@example.com');
  assert.equal(m.text.trim(), 'On its way!\n\n— Purenyx Support');
  await close();
});

test('subject never doubles Re:', async () => {
  const { agent, mail, pool, ticketId, close } = await setup();
  await pool.query("update tickets set subject='RE: Refund' where id=$1", [ticketId]);
  await agent.post(`/api/tickets/${ticketId}/reply`).send({ body: 'ok' });
  assert.equal((await simpleParser(mail.calls.gmailSend[0].raw)).subject, 'RE: Refund');
  await close();
});

test('close flag closes ticket, otherwise pending', async () => {
  const { agent, pool, ticketId, close } = await setup();
  await agent.post(`/api/tickets/${ticketId}/reply`).send({ body: 'a' });
  assert.equal((await pool.query('select status from tickets')).rows[0].status, 'pending');
  await agent.post(`/api/tickets/${ticketId}/reply`).send({ body: 'b', close: true });
  assert.equal((await pool.query('select status from tickets')).rows[0].status, 'closed');
  await close();
});

test('empty body is 400 and missing inbox is 409', async () => {
  const { agent, pool, ticketId, close } = await setup();
  assert.equal((await agent.post(`/api/tickets/${ticketId}/reply`).send({ body: '   ' })).status, 400);
  await pool.query('delete from inboxes');
  const res = await agent.post(`/api/tickets/${ticketId}/reply`).send({ body: 'hi' });
  assert.equal(res.status, 409);
  assert.deepEqual(res.body, { error: 'no_inbox' });
  await close();
});

test('sent copy picked up by the poller is not stored twice', async () => {
  const { agent, pool, ticketId, close } = await setup({ env: { SEND_MODE: 'live' } });
  await agent.post(`/api/tickets/${ticketId}/reply`).send({ body: 'hello' });
  const r = await ingestMessage(pool, { clientId: 1, storeId: 1, direction: 'out', providerThreadId: 'th-9', providerMessageId: 'gm-1', rfcMessageId: '<gmail-rewrote@x>',
    from: { email: 'support@purenyx.co', name: '' }, to: 'maria@example.com', subject: 'Re: Where is my order?', text: 'hello', date: new Date() });
  assert.equal(r.duplicate, true);
  assert.equal((await pool.query("select count(*)::int n from messages where direction='out'")).rows[0].n, 1);
  await close();
});
