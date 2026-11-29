import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp, loginAs } from './helpers.js';
import { encrypt } from '../src/lib/crypto.js';
import { shopifyQuery, clearShopifyTokenCache } from '../src/integrations/shopify.js';

const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
const ccStore = { id: 7, name: 'Purenyx', shop_domain: 'purenyx.myshopify.com', shopify_client_id: 'cid', shopify_client_secret_enc: encrypt('csecret') };

beforeEach(() => clearShopifyTokenCache());

function fakeShopify({ tokenStatus = 200, tokens = ['tok1', 'tok2'] } = {}) {
  const calls = [];
  let n = 0;
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    if (url.endsWith('/admin/oauth/access_token')) {
      if (tokenStatus !== 200) return reply(tokenStatus, { error: 'invalid_client' });
      return reply(200, { access_token: tokens[n++], scope: 'read_orders', expires_in: 86399 });
    }
    return reply(200, { data: { shop: { name: 'Purenyx' } } });
  };
  return { calls, fetchImpl };
}

test('client credentials: exchanges id and secret for a token, then queries with it', async () => {
  const { calls, fetchImpl } = fakeShopify();
  const data = await shopifyQuery(ccStore, '{shop{name}}', {}, fetchImpl);
  assert.equal(data.shop.name, 'Purenyx');
  assert.equal(calls[0].url, 'https://purenyx.myshopify.com/admin/oauth/access_token');
  const form = new URLSearchParams(calls[0].opts.body);
  assert.equal(form.get('grant_type'), 'client_credentials');
  assert.equal(form.get('client_id'), 'cid');
  assert.equal(form.get('client_secret'), 'csecret');
  assert.equal(calls[1].opts.headers['X-Shopify-Access-Token'], 'tok1');
});

test('client credentials: token is reused until close to expiry, then renewed', async () => {
  const { calls, fetchImpl } = fakeShopify();
  const t0 = Date.parse('2026-11-30T00:00:00Z');
  await shopifyQuery(ccStore, '{shop{name}}', {}, fetchImpl, { now: () => t0 });
  await shopifyQuery(ccStore, '{shop{name}}', {}, fetchImpl, { now: () => t0 + 60 * 60 * 1000 });
  assert.equal(calls.filter((c) => c.url.endsWith('access_token')).length, 1);
  await shopifyQuery(ccStore, '{shop{name}}', {}, fetchImpl, { now: () => t0 + 24 * 60 * 60 * 1000 });
  assert.equal(calls.filter((c) => c.url.endsWith('access_token')).length, 2);
  assert.equal(calls.at(-1).opts.headers['X-Shopify-Access-Token'], 'tok2');
});

test('client credentials: rejected id or secret maps to auth error', async () => {
  const { fetchImpl } = fakeShopify({ tokenStatus: 400 });
  await assert.rejects(shopifyQuery(ccStore, '{shop{name}}', {}, fetchImpl), (e) => e.code === 'auth');
});

test('client credentials: a 401 drops the cached token so the next call gets a new one', async () => {
  const { calls, fetchImpl } = fakeShopify();
  await shopifyQuery(ccStore, '{shop{name}}', {}, fetchImpl);
  const failing = async (url, opts) => (url.endsWith('graphql.json') ? reply(401, {}) : fetchImpl(url, opts));
  await assert.rejects(shopifyQuery(ccStore, '{shop{name}}', {}, failing), (e) => e.code === 'auth');
  await shopifyQuery(ccStore, '{shop{name}}', {}, fetchImpl);
  assert.equal(calls.filter((c) => c.url.endsWith('access_token')).length, 2);
});

test('store without any Shopify credentials reports not_connected', async () => {
  const { fetchImpl } = fakeShopify();
  await assert.rejects(shopifyQuery({ id: 9, name: 'X', shop_domain: null }, '{shop{name}}', {}, fetchImpl), (e) => e.code === 'not_connected');
});

test('a store can be added with just a name, and Shopify connected later', async () => {
  const { app, close } = await buildApp();
  const admin = await loginAs(app, 'admin');
  const created = await admin.post('/api/stores').send({ name: 'Seora' });
  assert.equal(created.status, 201);
  let list = (await admin.get('/api/stores')).body.stores;
  assert.equal(list[0].hasShopify, false);
  assert.equal(list[0].shopDomain, null);

  const patched = await admin.patch(`/api/stores/${created.body.id}`).send({ shopDomain: 'seora.myshopify.com', shopifyClientId: 'cid', shopifyClientSecret: 'shh' });
  assert.equal(patched.status, 200);
  list = (await admin.get('/api/stores')).body.stores;
  assert.equal(list[0].hasShopify, true);
  assert.equal(list[0].shopifyClientId, 'cid');
  assert.ok(!JSON.stringify(list).includes('shh'));
  await close();
});

test('adding a store with Shopify credentials needs the address and both id and secret', async () => {
  const { app, close } = await buildApp();
  const admin = await loginAs(app, 'admin');
  const noSecret = await admin.post('/api/stores').send({ name: 'P', shopDomain: 'p.myshopify.com', shopifyClientId: 'cid' });
  assert.equal(noSecret.status, 400);
  assert.equal(noSecret.body.field, 'shopifyClientSecret');
  const noDomain = await admin.post('/api/stores').send({ name: 'P', shopifyClientId: 'cid', shopifyClientSecret: 's' });
  assert.equal(noDomain.status, 400);
  assert.equal(noDomain.body.field, 'shopDomain');
  const ok = await admin.post('/api/stores').send({ name: 'P', shopDomain: 'p.myshopify.com', shopifyClientId: 'cid', shopifyClientSecret: 's' });
  assert.equal(ok.status, 201);
  await close();
});

test('customer lookup includes stores connected with client credentials', async () => {
  const { fetchImpl } = fakeShopify();
  const urls = [];
  const shopifyFetch = async (url, opts) => {
    urls.push(url);
    if (url.endsWith('graphql.json')) return reply(200, { data: { customers: { nodes: [] } } });
    return fetchImpl(url, opts);
  };
  const { app, close } = await buildApp({ shopifyFetch });
  const admin = await loginAs(app, 'admin');
  await admin.post('/api/stores').send({ name: 'P', shopDomain: 'p.myshopify.com', shopifyClientId: 'cid', shopifyClientSecret: 's' });
  await admin.post('/api/stores').send({ name: 'NoShop' });
  const res = await admin.get('/api/customers/orders?email=a@b.com');
  assert.equal(res.status, 200);
  assert.equal(res.body.results.length, 1);
  assert.equal(res.body.results[0].storeName, 'P');
  assert.ok(urls.some((u) => u.endsWith('/admin/oauth/access_token')));
  await close();
});
