import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simpleParser } from 'mailparser';
import { buildApp, loginAs } from './helpers.js';
import { ingestMessage } from '../src/mail/ingest.js';

function stubMail() {
  const calls = { gmailSend: [], smtpSend: [], imapAppendDraft: [] };
  return {
    calls,
    gmailSend: async (inbox, raw, opts) => { calls.gmailSend.push({ inbox, raw, opts }); return { id: 'gm-1' }; },
    smtpSend: async (inbox, raw) => { calls.smtpSend.push({ inbox, raw }); return { id: null }; },
    imapAppendDraft: async (inbox, raw) => { calls.imapAppendDraft.push({ inbox, raw }); return { id: null }; },
  };
}

async function setup({ provider = 'imap', env = {} } = {}) {
  const mail = stubMail();
  const ctx = await buildApp({ mail, env });
  await ctx.pool.query("insert into stores (id, name, signature) values (1,'Purenyx','— Purenyx')");
  await ctx.pool.query("insert into inboxes (store_id, provider, address) values (1,$1,'support@purenyx.co')", [provider]);
  const r = await ingestMessage(ctx.pool, { clientId: 1, storeId: 1, direction: 'in', providerThreadId: 't1', providerMessageId: 'm1', rfcMessageId: '<c1@mail.com>',
    from: { email: 'maria@example.com', name: 'Maria' }, to: 'support@purenyx.co', subject: 'Damaged item', text: 'The bottle arrived broken.', date: new Date('2026-12-01T10:00:00Z') });
  const agent = await loginAs(ctx.app, 'agent');
  return { ...ctx, mail, agent, ticketId: r.ticketId };
}

test('forward sends the conversation to another address from the store mailbox (live)', async () => {
  const { agent, mail, ticketId, pool, close } = await setup({ env: { SEND_MODE: 'live' } });
  const res = await agent.post(`/api/tickets/${ticketId}/forward`).send({ to: ' Warehouse@Example.com ', body: 'Please send a replacement.' });
  assert.equal(res.status, 200);
  assert.equal(res.body.mode, 'sent');
  assert.equal(mail.calls.smtpSend.length, 1);
  const m = await simpleParser(mail.calls.smtpSend[0].raw);
  assert.equal(m.to.text, 'warehouse@example.com');
  assert.equal(m.from.text, 'support@purenyx.co');
  assert.equal(m.subject, 'Fwd: Damaged item');
  assert.match(m.text, /Please send a replacement\./);
  assert.match(m.text, /The bottle arrived broken\./);
  assert.match(m.text, /maria@example\.com/);
  const { rows } = await pool.query('select direction, kind, to_addr, mode from messages where kind=$1', ['forward']);
  assert.deepEqual(rows, [{ direction: 'out', kind: 'forward', to_addr: 'warehouse@example.com', mode: 'sent' }]);
  const t = (await pool.query('select status from tickets where id=$1', [ticketId])).rows[0];
  assert.equal(t.status, 'open', 'forwarding does not change the ticket status');
  await close();
});

test('forward needs a valid email address', async () => {
  const { agent, ticketId, close } = await setup();
  const res = await agent.post(`/api/tickets/${ticketId}/forward`).send({ to: 'not-an-email', body: 'x' });
  assert.equal(res.status, 400);
  assert.deepEqual(res.body, { error: 'invalid', field: 'to' });
  await close();
});

test('forward in test mode saves a draft and sends nothing', async () => {
  const { agent, mail, ticketId, close } = await setup();
  const res = await agent.post(`/api/tickets/${ticketId}/forward`).send({ to: 'ops@example.com', body: '' });
  assert.equal(res.status, 200);
  assert.equal(res.body.mode, 'draft');
  assert.equal(mail.calls.smtpSend.length, 0);
  await close();
});

test('the ticket shows forwards and the channel of logged replies', async () => {
  const { agent, ticketId, close } = await setup();
  await agent.post(`/api/tickets/${ticketId}/forward`).send({ to: 'ops@example.com', body: 'FYI' });
  assert.equal((await agent.post(`/api/tickets/${ticketId}/log`).send({ text: 'Called her back', direction: 'out', channel: 'call' })).status, 201);
  assert.equal((await agent.post(`/api/tickets/${ticketId}/log`).send({ text: 'x', direction: 'out', channel: 'fax' })).status, 400);
  const d = (await agent.get(`/api/tickets/${ticketId}`)).body;
  const fwd = d.messages.find((m) => m.kind === 'forward');
  assert.equal(fwd.to, 'ops@example.com');
  const logged = d.messages.find((m) => m.body === 'Called her back');
  assert.equal(logged.channel, 'call');
  assert.equal(logged.kind, 'message');
  await close();
});

test('view-only users cannot forward', async () => {
  const { app, ticketId, close } = await setup();
  const obs = await loginAs(app, 'observer');
  assert.equal((await obs.post(`/api/tickets/${ticketId}/forward`).send({ to: 'a@b.co', body: 'x' })).status, 403);
  await close();
});
