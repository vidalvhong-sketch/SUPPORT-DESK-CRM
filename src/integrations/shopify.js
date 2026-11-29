import { decrypt } from '../lib/crypto.js';

export const SHOPIFY_API_VERSION = '2026-10';

export class ShopifyError extends Error {
  constructor(code, message) { super(message || code); this.code = code; }
}

export async function shopifyQuery(store, query, variables = {}, fetchImpl = fetch, { timeoutMs = 8000 } = {}) {
  let res;
  try {
    res = await fetchImpl(`https://${store.shop_domain}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
      method: 'POST', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': decrypt(store.shopify_token_enc) },
      body: JSON.stringify({ query, variables }),
    });
  } catch (e) { throw new ShopifyError('unavailable', e.message); }
  if (res.status === 401 || res.status === 403) throw new ShopifyError('auth');
  if (res.status === 429) throw new ShopifyError('rate_limited');
  if (res.status >= 500) throw new ShopifyError('unavailable');
  const body = await res.json();
  if (Array.isArray(body.errors) && body.errors.length) {
    if (body.errors.some((e) => e.extensions?.code === 'THROTTLED')) throw new ShopifyError('rate_limited');
    throw new ShopifyError('graphql', body.errors.map((e) => e.message).join('; '));
  }
  if (body.errors) throw new ShopifyError('graphql', String(body.errors));
  return body.data;
}

const CUSTOMER_ORDERS = `query($q: String!) {
  customers(first: 1, query: $q) { nodes {
    displayName email numberOfOrders amountSpent { amount currencyCode }
    orders(first: 10, sortKey: CREATED_AT, reverse: true) { nodes {
      name createdAt displayFinancialStatus displayFulfillmentStatus
      totalPriceSet { shopMoney { amount currencyCode } }
      fulfillments { deliveredAt trackingInfo { number url } }
      refunds { createdAt totalRefundedSet { shopMoney { amount } } }
      tags note
    } }
  } }
}`;

const searchTerm = (email) => `email:"${String(email).replace(/["\\]/g, (c) => '\\' + c)}"`;

function mapOrder(o) {
  const fulfillments = o.fulfillments || [];
  const delivered = fulfillments.map((f) => f.deliveredAt).filter(Boolean).sort();
  return {
    name: o.name, createdAt: o.createdAt,
    financialStatus: o.displayFinancialStatus, fulfillmentStatus: o.displayFulfillmentStatus,
    total: { amount: o.totalPriceSet?.shopMoney?.amount, currency: o.totalPriceSet?.shopMoney?.currencyCode },
    tracking: fulfillments.flatMap((f) => (f.trackingInfo || []).map((t) => ({ number: t.number, url: t.url }))),
    deliveredAt: delivered.length ? delivered[delivered.length - 1] : null,
    refunds: (o.refunds || []).map((r) => ({ amount: r.totalRefundedSet?.shopMoney?.amount, createdAt: r.createdAt })),
    tags: o.tags || [], note: o.note ?? null,
  };
}

export async function findCustomerOrders(stores, email, fetchImpl = fetch) {
  const settled = await Promise.allSettled(stores.map((s) => shopifyQuery(s, CUSTOMER_ORDERS, { q: searchTerm(email) }, fetchImpl)));
  return settled.map((r, i) => {
    const s = stores[i];
    const base = { storeId: s.id, storeName: s.name };
    if (r.status === 'rejected') return { ...base, ok: false, error: r.reason?.code || 'unavailable', orders: [] };
    const c = r.value?.customers?.nodes?.[0];
    if (!c) return { ...base, ok: true, customer: null, orders: [] };
    return {
      ...base, ok: true,
      customer: { name: c.displayName, email: c.email, numberOfOrders: Number(c.numberOfOrders), amountSpent: { amount: c.amountSpent?.amount, currency: c.amountSpent?.currencyCode } },
      orders: (c.orders?.nodes || []).map(mapOrder),
    };
  });
}
