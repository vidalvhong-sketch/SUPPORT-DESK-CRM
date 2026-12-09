import express from 'express';
import { requireRole } from '../auth/middleware.js';
import { encrypt } from '../lib/crypto.js';
import { shopifyQuery, findCustomerOrders, hasShopify } from './shopify.js';
import { newInboundKey, forwardAddress } from '../mail/inbound.js';

const DOMAIN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;
const view = (s, env) => ({ id: s.id, forwardAddress: forwardAddress(s, env), name: s.name, shopDomain: s.shop_domain, hasShopify: hasShopify(s), shopifyClientId: s.shopify_client_id, signature: s.signature, phoneNumber: s.phone_number || null });

export async function listStores(pool, clientId) {
  const { rows } = await pool.query('select * from stores where client_id=$1 order by name', [clientId]);
  return rows;
}

export function storeRoutes({ pool, shopifyFetch, env = {} }) {
  const r = express.Router();
  const admin = requireRole('admin');

  r.get('/stores', async (req, res) => res.json({ stores: (await listStores(pool, req.user.client_id)).map((s) => view(s, env)) }));

  const str = (v) => (v === undefined || v === null ? undefined : String(v).trim());

  // Shopify is optional. When credentials are given, the .myshopify.com address and both ID and secret are needed.
  function validate(body, creating, existing = {}) {
    const name = str(body.name);
    const domain = body.shopDomain === undefined ? undefined : (str(body.shopDomain).toLowerCase() || null);
    const clientId = str(body.shopifyClientId) || undefined;
    const clientSecret = str(body.shopifyClientSecret) || undefined;
    const token = str(body.shopifyToken) || undefined;
    if ((creating || name !== undefined) && (!name || name.length > 80)) return { field: 'name' };
    if (domain && !DOMAIN.test(domain)) return { field: 'shopDomain' };
    if (clientSecret && !(clientId || existing.shopify_client_id)) return { field: 'shopifyClientId' };
    if (clientId && !clientSecret && !(existing.shopify_client_secret_enc && clientId === existing.shopify_client_id)) return { field: 'shopifyClientSecret' };
    const finalDomain = domain === undefined ? existing.shop_domain : domain;
    if ((clientId || clientSecret || token) && !finalDomain) return { field: 'shopDomain' };
    return { name, domain, clientId, clientSecret, token };
  }

  r.post('/stores', admin, async (req, res) => {
    const v = validate(req.body || {}, true);
    if (v.field) return res.status(400).json({ error: 'invalid', field: v.field });
    for (let attempt = 0; ; attempt++) {
      try {
        const { rows } = await pool.query(`insert into stores (client_id, name, shop_domain, shopify_token_enc, shopify_client_id, shopify_client_secret_enc, signature, inbound_key)
          values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
          [req.user.client_id, v.name, v.domain || null, v.token ? encrypt(v.token) : null, v.clientId || null,
            v.clientSecret ? encrypt(v.clientSecret) : null, String(req.body.signature || ''), newInboundKey(v.name)]);
        return res.status(201).json({ id: rows[0].id });
      } catch (e) {
        if (e.code !== '23505' || attempt >= 4) throw e; // forwarding key collision: try another
      }
    }
  });

  r.patch('/stores/:id', admin, async (req, res) => {
    const existing = (await pool.query('select * from stores where id=$1 and client_id=$2', [req.params.id, req.user.client_id])).rows[0];
    if (!existing) return res.status(404).json({ error: 'not_found' });
    const v = validate(req.body || {}, false, existing);
    if (v.field) return res.status(400).json({ error: 'invalid', field: v.field });
    await pool.query(`update stores set name=coalesce($3,name), shop_domain=case when $4::boolean then $5 else shop_domain end,
      shopify_token_enc=coalesce($6,shopify_token_enc), shopify_client_id=coalesce($7,shopify_client_id),
      shopify_client_secret_enc=coalesce($8,shopify_client_secret_enc), signature=coalesce($9,signature) where id=$1 and client_id=$2`,
      [req.params.id, req.user.client_id, v.name ?? null, v.domain !== undefined, v.domain ?? null, v.token ? encrypt(v.token) : null,
        v.clientId ?? null, v.clientSecret ? encrypt(v.clientSecret) : null, req.body.signature ?? null]);
    res.json({ ok: true });
  });

  r.delete('/stores/:id', admin, async (req, res) => {
    await pool.query('delete from stores where id=$1 and client_id=$2', [req.params.id, req.user.client_id]);
    res.status(204).end();
  });

  r.post('/stores/:id/test', admin, async (req, res) => {
    const { rows } = await pool.query('select * from stores where id=$1 and client_id=$2', [req.params.id, req.user.client_id]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    try {
      const data = await shopifyQuery(rows[0], '{ shop { name } }', {}, shopifyFetch);
      res.json({ ok: true, shopName: data.shop.name });
    } catch (e) { res.json({ ok: false, error: e.code || 'unavailable' }); }
  });

  r.get('/customers/orders', async (req, res) => {
    const email = String(req.query.email || '').trim();
    if (!email) return res.status(400).json({ error: 'invalid', field: 'email' });
    const stores = (await listStores(pool, req.user.client_id)).filter(hasShopify);
    res.json({ results: await findCustomerOrders(stores, email, shopifyFetch) });
  });
  return r;
}
