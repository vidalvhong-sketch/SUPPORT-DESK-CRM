import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp, loginAs } from './helpers.js';
import { orderFacts } from '../src/replydesk/facts.js';
import { getGuidance } from '../src/replydesk/ai.js';
import { ingestMessage } from '../src/mail/ingest.js';

const order = (name, createdAt, deliveredAt, extra = {}) => ({ name, createdAt, deliveredAt, financialStatus: 'PAID', fulfillmentStatus: 'FULFILLED', total: { amount: '60.25', currency: 'USD' }, tracking: [], refunds: [], tags: [], note: null, ...extra });
const results = [
  { storeId: 1, storeName: 'Purenyx', ok: true, customer: {}, orders: [order('#4821', '2026-10-20T10:00:00Z', '2026-11-01T15:00:00Z')] },
  { storeId: 2, storeName: 'Seora', ok: true, customer: {}, orders: [order('#900', '2026-11-25T10:00:00Z', null)] },
];
const NOW = new Date('2026-12-05T08:00:00Z');

test('days since delivery computed from shopify in the ticket store', () => {
  const f = orderFacts(results, 1, NOW);
  assert.deepEqual(f, { found: true, storeName: 'Purenyx', orderName: '#4821', orderedAt: '2026-10-20T10:00:00Z', deliveredAt: '2026-11-01T15:00:00Z',
    daysSinceDelivery: 34, daysSinceOrder: 46, total: '60.25', currency: 'USD', financialStatus: 'PAID', fulfillmentStatus: 'FULFILLED', refunded: false });
});

test('falls back to newest order in any store', () => {
  const f = orderFacts(results, 3, NOW);
  assert.equal(f.orderName, '#900');
  assert.equal(f.daysSinceDelivery, null);
});

test('no order gives found false', () => {
  assert.deepEqual(orderFacts([{ storeId: 1, storeName: 'Purenyx', ok: true, customer: null, orders: [] }], 1, NOW), { found: false });
  assert.deepEqual(orderFacts([{ storeId: 1, storeName: 'Purenyx', ok: true, customer: null, orders: [] }, { storeId: 2, storeName: 'Seora', ok: false, error: 'auth', orders: [] }], 1, NOW), { found: false, lookupFailed: ['Seora'] });
});

const policies = [{ section: 'Refunds', body: 'Refunds within 30 days of delivery. After that, offer store credit.' }];

test('no order: prompt says no order and contains no dates', async () => {
  let prompt;
  const ai = { complete: async (p) => { prompt = p.prompt; return JSON.stringify({ policySection: 'Refunds', applies: 'No order to check', recommendedAction: 'Ask for order number', confidence: 'low' }); } };
  await getGuidance(ai, { storeName: 'Purenyx', policies, facts: { found: false }, customerMessage: 'I want a refund' });
  assert.match(prompt, /No Shopify order found for this customer\./);
  assert.doesNotMatch(prompt, /\d{4}-\d{2}-\d{2}/);
});

test('no policies skips ai', async () => {
  let called = false;
  const g = await getGuidance({ complete: async () => { called = true; return '{}'; } }, { storeName: 'P', policies: [], facts: { found: false }, customerMessage: 'x' });
  assert.equal(called, false);
  assert.deepEqual(g, { policySection: null, applies: 'No policies saved for this store yet.', recommendedAction: "Ask an admin to add this store's policies.", confidence: 'low' });
});

test('bad ai json retried once then low confidence', async () => {
  let calls = 0;
  const g = await getGuidance({ complete: async () => { calls++; return 'not json'; } }, { storeName: 'P', policies, facts: { found: false }, customerMessage: 'x' });
  assert.equal(calls, 2);
  assert.equal(g.confidence, 'low');
  assert.equal(g.applies, 'Could not evaluate this message.');
});

const shopReply = { ok: true, status: 200, json: async () => ({ data: { customers: { nodes: [{ displayName: 'Maria', email: 'maria@example.com', numberOfOrders: '1', amountSpent: { amount: '60.25', currencyCode: 'USD' },
  orders: { nodes: [{ name: '#4821', createdAt: '2026-10-20T10:00:00Z', displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'FULFILLED', totalPriceSet: { shopMoney: { amount: '60.25', currencyCode: 'USD' } },
    fulfillments: [{ deliveredAt: '2026-11-01T15:00:00Z', trackingInfo: [] }], refunds: [], tags: [], note: null }] } }] } } }) };

async function routeSetup(aiText) {
  const prompts = [];
  const ai = { complete: async (p) => { prompts.push(p); return typeof aiText === 'function' ? aiText(p) : aiText; } };
  const ctx = await buildApp({ ai, shopifyFetch: async () => shopReply, now: () => NOW });
  const admin = await loginAs(ctx.app, 'admin', 'boss@example.com', 'Vhong');
  const s = await admin.post('/api/stores').send({ name: 'Purenyx', shopDomain: 'purenyx.myshopify.com', shopifyToken: 't' });
  const t = await ingestMessage(ctx.pool, { clientId: 1, storeId: s.body.id, direction: 'in', rfcMessageId: '<a@x>', providerMessageId: 'a', from: { email: 'maria@example.com', name: 'Maria Santos' }, to: 'x', subject: 'Refund', text: 'Can I get a refund?', date: NOW });
  return { ...ctx, admin, storeId: s.body.id, ticketId: t.ticketId, prompts };
}

test('guidance route: facts come from shopify even if ai claims other dates; saved to policy_checks', async () => {
  const { admin, pool, storeId, ticketId, prompts, close } = await routeSetup(JSON.stringify({ policySection: 'Refunds', applies: 'Delivered 2026-01-01, outside window', recommendedAction: 'Offer store credit', confidence: 'high', deliveredAt: '2026-01-01' }));
  const put = await admin.put(`/api/stores/${storeId}/policies`).send({ sections: policies });
  assert.equal(put.status, 200);
  const res = await admin.post(`/api/tickets/${ticketId}/guidance`);
  assert.equal(res.status, 200);
  assert.equal(res.body.facts.deliveredAt, '2026-11-01T15:00:00Z');
  assert.equal(res.body.facts.daysSinceDelivery, 34);
  assert.equal(res.body.guidance.deliveredAt, undefined);
  assert.equal(res.body.guidance.recommendedAction, 'Offer store credit');
  assert.match(prompts[0].prompt, /Days since delivery: 34/);
  assert.match(prompts[0].prompt, /Can I get a refund\?/);
  const { rows } = await pool.query('select kind from policy_checks');
  assert.deepEqual(rows, [{ kind: 'guidance' }]);
  await close();
});

test('draft route returns plain text from ai', async () => {
  const { admin, storeId, ticketId, prompts, close } = await routeSetup((p) => (p.json ? JSON.stringify({ policySection: 'Refunds', applies: 'x', recommendedAction: 'Offer store credit', confidence: 'high' }) : 'Hi Maria, we can offer store credit.\n\nVhong'));
  await admin.put(`/api/stores/${storeId}/policies`).send({ sections: policies });
  const res = await admin.post(`/api/tickets/${ticketId}/draft`);
  assert.equal(res.status, 200);
  assert.equal(res.body.text, 'Hi Maria, we can offer store credit.\n\nVhong');
  const draftPrompt = prompts.find((p) => !p.json).prompt;
  assert.match(draftPrompt, /Customer first name: Maria/);
  assert.match(draftPrompt, /Sign off as: Vhong/);
  await close();
});

test('policies: agents read, cannot edit', async () => {
  const { app, admin, storeId, close } = await routeSetup('{}');
  await admin.put(`/api/stores/${storeId}/policies`).send({ sections: policies });
  const agent = await loginAs(app, 'agent');
  const get = await agent.get(`/api/stores/${storeId}/policies`);
  assert.deepEqual(get.body, { sections: policies });
  assert.equal((await agent.put(`/api/stores/${storeId}/policies`).send({ sections: [] })).status, 403);
  await close();
});
