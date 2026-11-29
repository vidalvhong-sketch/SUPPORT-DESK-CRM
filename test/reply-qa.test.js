import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { buildApp, loginAs } from './helpers.js';
import { reviewReply } from '../src/replydesk/ai.js';
import { ingestMessage } from '../src/mail/ingest.js';

const policies = [{ section: 'Refunds', body: 'Refunds within 30 days of delivery. After that, offer store credit.' }];
const facts = { found: true, storeName: 'Purenyx', orderName: '#4821', orderedAt: '2026-10-20T10:00:00Z', deliveredAt: '2026-11-01T15:00:00Z', daysSinceDelivery: 34, daysSinceOrder: 46, total: '60.25', currency: 'USD', financialStatus: 'PAID', fulfillmentStatus: 'FULFILLED', refunded: false };
const PASS = JSON.stringify({ verdict: 'pass', issues: [], summary: 'Matches the refund policy.' });
const REVIEW = JSON.stringify({ verdict: 'review', summary: 'Promises a refund outside the window.', issues: [
  { type: 'policy', text: 'Delivered 34 days ago; refunds are only within 30 days.', policySection: 'Refunds' },
  { type: 'tone', text: 'Sounds abrupt.' }] });

test('reviewReply passes a reply that follows the policy', async () => {
  const qa = await reviewReply({ complete: async () => PASS }, { storeName: 'Purenyx', policies, facts, customerMessage: 'Refund?', reply: 'We can offer store credit.' });
  assert.deepEqual(qa, { verdict: 'pass', issues: [], summary: 'Matches the refund policy.' });
});

test('reviewReply lists issues and keeps only known issue types', async () => {
  const raw = JSON.parse(REVIEW);
  raw.issues.push({ type: 'weird', text: 'x' }, { type: 'facts' });
  const qa = await reviewReply({ complete: async () => JSON.stringify(raw) }, { storeName: 'Purenyx', policies, facts, customerMessage: 'Refund?', reply: 'Refund done!' });
  assert.equal(qa.verdict, 'review');
  assert.deepEqual(qa.issues.map((i) => i.type), ['policy', 'tone', 'other']);
  assert.equal(qa.issues[0].policySection, 'Refunds');
});

test('reviewReply never says pass when it found issues', async () => {
  const qa = await reviewReply({ complete: async () => JSON.stringify({ verdict: 'pass', issues: [{ type: 'facts', text: 'Wrong order number #999.' }], summary: '' }) },
    { storeName: 'P', policies, facts, customerMessage: 'x', reply: 'Your order #999' });
  assert.equal(qa.verdict, 'review');
});

test('reviewReply gives the AI the policies, order facts, customer message and the reply', async () => {
  let p;
  await reviewReply({ complete: async (x) => { p = x; return PASS; } }, { storeName: 'Purenyx', policies, facts, customerMessage: 'Can I get a refund?', reply: 'Sure, refund issued!' });
  assert.match(p.prompt, /Refunds within 30 days/);
  assert.match(p.prompt, /#4821/);
  assert.match(p.prompt, /Can I get a refund\?/);
  assert.match(p.prompt, /Sure, refund issued!/);
  assert.equal(p.json, true);
});

test('unreadable AI output twice gives verdict unavailable', async () => {
  let calls = 0;
  const qa = await reviewReply({ complete: async () => { calls++; return 'nope'; } }, { storeName: 'P', policies, facts, customerMessage: 'x', reply: 'y' });
  assert.equal(calls, 2);
  assert.equal(qa.verdict, 'unavailable');
});

async function setup(aiText, env = {}) {
  const ai = { complete: async () => { if (aiText instanceof Error) throw aiText; return aiText; } };
  const mail = { smtpSend: async () => {} };
  const ctx = await buildApp({ ai, mail, shopifyFetch: async () => ({ ok: true, status: 200, json: async () => ({ data: { customers: { nodes: [] } } }) }), env: { SEND_MODE: 'live', ...env } });
  await ctx.pool.query("insert into stores (id, name) values (1, 'Purenyx')");
  await ctx.pool.query("insert into inboxes (store_id, provider, address, smtp_host, smtp_port, username, password_enc) values (1, 'forward', 'support@purenyx.co', 'smtp.x', 465, 'u', 'p')");
  await ctx.pool.query("insert into policies (store_id, section, body) values (1, 'Refunds', 'Refunds within 30 days of delivery.')");
  const { ticketId } = await ingestMessage(ctx.pool, { clientId: 1, storeId: 1, direction: 'in', rfcMessageId: '<q1@x>', from: { email: 'maria@example.com', name: 'Maria' },
    to: 'support@purenyx.co', subject: 'Refund', text: 'Can I get a refund?', date: new Date() });
  const agent = await loginAs(ctx.app, 'agent');
  return { ...ctx, agent, ticketId };
}

test('QA route reviews the reply and records the check', async () => {
  const { agent, pool, ticketId, close } = await setup(REVIEW);
  const r = await agent.post(`/api/tickets/${ticketId}/qa`).send({ body: 'Refund issued!' });
  assert.equal(r.status, 200);
  assert.equal(r.body.qa.verdict, 'review');
  assert.equal(r.body.qa.issues.length, 2);
  assert.ok(r.body.checkId);
  const row = (await pool.query("select kind, input->>'reply' reply, result->>'verdict' verdict from policy_checks where id=$1", [r.body.checkId])).rows[0];
  assert.deepEqual(row, { kind: 'qa', reply: 'Refund issued!', verdict: 'review' });
  await close();
});

test('QA needs some reply text', async () => {
  const { agent, ticketId, close } = await setup(PASS);
  assert.equal((await agent.post(`/api/tickets/${ticketId}/qa`).send({ body: '  ' })).status, 400);
  await close();
});

test('when the AI is down, QA says so instead of blocking the agent', async () => {
  const { agent, ticketId, close } = await setup(new Error('no api key'));
  const r = await agent.post(`/api/tickets/${ticketId}/qa`).send({ body: 'Hi' });
  assert.equal(r.status, 200);
  assert.equal(r.body.qa.verdict, 'unavailable');
  await close();
});

test('sending links the QA check and records whether the agent sent despite issues', async () => {
  const { agent, pool, ticketId, close } = await setup(REVIEW);
  const { checkId } = (await agent.post(`/api/tickets/${ticketId}/qa`).send({ body: 'Refund issued!' })).body;
  assert.equal((await agent.post(`/api/tickets/${ticketId}/reply`).send({ body: 'Refund issued!', qaCheckId: checkId })).status, 200);
  const row = (await pool.query('select outcome, message_id from policy_checks where id=$1', [checkId])).rows[0];
  assert.equal(row.outcome, 'sent_with_issues');
  assert.ok(row.message_id);
  await close();
});

test('a passed check is recorded as sent', async () => {
  const { agent, pool, ticketId, close } = await setup(PASS);
  const { checkId } = (await agent.post(`/api/tickets/${ticketId}/qa`).send({ body: 'Store credit offered.' })).body;
  await agent.post(`/api/tickets/${ticketId}/reply`).send({ body: 'Store credit offered.', qaCheckId: checkId });
  assert.equal((await pool.query('select outcome from policy_checks where id=$1', [checkId])).rows[0].outcome, 'sent');
  await close();
});

test('observers cannot run QA', async () => {
  const { app, ticketId, close } = await setup(PASS);
  const obs = await loginAs(app, 'observer', 'tyler@example.com');
  assert.equal((await obs.post(`/api/tickets/${ticketId}/qa`).send({ body: 'x' })).status, 403);
  await close();
});

test('QA before sending is on by default and an admin can turn it off', async () => {
  const { app, close } = await setup(PASS);
  assert.equal((await request(app).get('/api/branding')).body.replyQa, true);
  const admin = await loginAs(app, 'admin');
  assert.equal((await admin.put('/api/branding').field('replyQa', 'false')).status, 200);
  assert.equal((await request(app).get('/api/branding')).body.replyQa, false);
  await close();
});
