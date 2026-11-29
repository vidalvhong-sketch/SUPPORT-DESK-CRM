import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp, loginAs } from './helpers.js';
import { encrypt } from '../src/lib/crypto.js';
import { findCustomerOrders, shopifyQuery, ShopifyError } from '../src/integrations/shopify.js';

const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
const customerPayload = {
  data: { customers: { nodes: [{
    displayName: 'Maria Santos', email: 'maria@example.com', numberOfOrders: '2', amountSpent: { amount: '120.50', currencyCode: 'USD' },
    orders: { nodes: [{
      name: '#4821', createdAt: '2026-10-20T10:00:00Z', displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'FULFILLED',
      totalPriceSet: { shopMoney: { amount: '60.25', currencyCode: 'USD' } },
      fulfillments: [{ deliveredAt: '2026-11-01T15:00:00Z', trackingInfo: [{ number: '1Z999', url: 'https://ups.com/1Z999' }] }],
      refunds: [{ createdAt: '2026-11-05T00:00:00Z', totalRefundedSet: { shopMoney: { amount: '10.00' } } }],
      tags: ['vip'], note: 'Gift wrap',
    }] },
  }] } },
};
const storeA = { id: 1, name: 'Purenyx', shop_domain: 'purenyx.myshopify.com', shopify_token_enc: encrypt('tokA') };
const storeB = { id: 2, name: 'Seora', shop_domain: 'seora.myshopify.com', shopify_token_enc: encrypt('tokB') };

test('parses orders with tracking and delivery date', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push({ url, opts }); return reply(200, customerPayload); };
  const [r] = await findCustomerOrders([storeA], 'maria@example.com', fetchImpl);
  assert.equal(calls[0].url, 'https://purenyx.myshopify.com/admin/api/2026-10/graphql.json');
  assert.equal(calls[0].opts.headers['X-Shopify-Access-Token'], 'tokA');
  assert.equal(r.ok, true);
  assert.deepEqual(r.customer, { name: 'Maria Santos', email: 'maria@example.com', numberOfOrders: 2, amountSpent: { amount: '120.50', currency: 'USD' } });
  assert.deepEqual(r.orders[0], {
    name: '#4821', createdAt: '2026-10-20T10:00:00Z', financialStatus: 'PAID', fulfillmentStatus: 'FULFILLED',
    total: { amount: '60.25', currency: 'USD' }, tracking: [{ number: '1Z999', url: 'https://ups.com/1Z999' }],
    deliveredAt: '2026-11-01T15:00:00Z', refunds: [{ amount: '10.00', createdAt: '2026-11-05T00:00:00Z' }], tags: ['vip'], note: 'Gift wrap',
  });
});

test('one store failing does not hide others', async () => {
  const fetchImpl = async (url) => (url.includes('purenyx') ? reply(401, { errors: 'bad' }) : reply(200, customerPayload));
  const res = await findCustomerOrders([storeA, storeB], 'maria@example.com', fetchImpl);
  assert.deepEqual(res[0], { storeId: 1, storeName: 'Purenyx', ok: false, error: 'auth', orders: [] });
  assert.equal(res[1].ok, true);
  assert.equal(res[1].orders.length, 1);
});

test('throttled maps to rate_limited', async () => {
  const fetchImpl = async () => reply(200, { errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }] });
  await assert.rejects(shopifyQuery(storeA, '{shop{name}}', {}, fetchImpl), (e) => e instanceof ShopifyError && e.code === 'rate_limited');
  const f429 = async () => reply(429, {});
  await assert.rejects(shopifyQuery(storeA, '{shop{name}}', {}, f429), (e) => e.code === 'rate_limited');
});

test('no customer returns ok with empty orders', async () => {
  const fetchImpl = async () => reply(200, { data: { customers: { nodes: [] } } });
  const [r] = await findCustomerOrders([storeA], 'nobody@example.com', fetchImpl);
  assert.deepEqual(r, { storeId: 1, storeName: 'Purenyx', ok: true, customer: null, orders: [] });
});

test('email is escaped inside the search query', async () => {
  let body;
  const fetchImpl = async (url, opts) => { body = JSON.parse(opts.body); return reply(200, { data: { customers: { nodes: [] } } }); };
  await findCustomerOrders([storeA], 'a"b@example.com', fetchImpl);
  assert.equal(body.variables.q, 'email:"a\\"b@example.com"');
});

test('store routes: token never returned, bad domain rejected, test button works', async () => {
  const fetchImpl = async (url, opts) => reply(200, { data: { shop: { name: 'Purenyx Store' } } });
  const { app, close } = await buildApp({ shopifyFetch: fetchImpl });
  const admin = await loginAs(app, 'admin');
  const bad = await admin.post('/api/stores').send({ name: 'X', shopDomain: 'evil.com', shopifyToken: 't' });
  assert.equal(bad.status, 400);
  assert.deepEqual(bad.body, { error: 'invalid', field: 'shopDomain' });
  const ok = await admin.post('/api/stores').send({ name: 'Purenyx', shopDomain: 'purenyx.myshopify.com', shopifyToken: 'shpat_secret', signature: 'Team Purenyx' });
  assert.equal(ok.status, 201);
  const list = await admin.get('/api/stores');
  assert.equal(JSON.stringify(list.body).includes('shpat_secret'), false);
  assert.equal(list.body.stores[0].hasShopify, true);
  const t = await admin.post(`/api/stores/${ok.body.id}/test`);
  assert.deepEqual(t.body, { ok: true, shopName: 'Purenyx Store' });
  const agent = await loginAs(app, 'agent');
  assert.equal((await agent.post('/api/stores').send({ name: 'Y', shopDomain: 'y.myshopify.com', shopifyToken: 't' })).status, 403);
  assert.equal((await agent.get('/api/stores')).status, 200);
  await close();
});

test('customer orders route searches every store', async () => {
  const fetchImpl = async () => reply(200, customerPayload);
  const { app, close } = await buildApp({ shopifyFetch: fetchImpl });
  const admin = await loginAs(app, 'admin');
  await admin.post('/api/stores').send({ name: 'Purenyx', shopDomain: 'purenyx.myshopify.com', shopifyToken: 'a' });
  await admin.post('/api/stores').send({ name: 'Seora', shopDomain: 'seora.myshopify.com', shopifyToken: 'b' });
  const obs = await loginAs(app, 'observer');
  const res = await obs.get('/api/customers/orders?email=maria@example.com');
  assert.equal(res.status, 200);
  assert.equal(res.body.results.length, 2);
  await close();
});
