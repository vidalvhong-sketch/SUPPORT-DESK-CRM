import express from 'express';
import { requireRole } from '../auth/middleware.js';
import { encrypt } from '../lib/crypto.js';
import { shopifyQuery, findCustomerOrders } from './shopify.js';

const DOMAIN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;
const view = (s) => ({ id: s.id, name: s.name, shopDomain: s.shop_domain, hasToken: !!s.shopify_token_enc, signature: s.signature });

export async function listStores(pool, clientId) {
  const { rows } = await pool.query('select * from stores where client_id=$1 order by name', [clientId]);
  return rows;
}

export function storeRoutes({ pool, shopifyFetch }) {
  const r = express.Router();
  const admin = requireRole('admin');

  r.get('/stores', async (req, res) => res.json({ stores: (await listStores(pool, req.user.client_id)).map(view) }));

  function validate(body, creating) {
    const name = body.name === undefined ? undefined : String(body.name).trim();
    const domain = body.shopDomain === undefined ? undefined : String(body.shopDomain).trim().toLowerCase();
    if ((creating || name !== undefined) && (!name || name.length > 80)) return { field: 'name' };
    if ((creating || domain !== undefined) && !DOMAIN.test(domain || '')) return { field: 'shopDomain' };
    if (creating && !body.shopifyToken) return { field: 'shopifyToken' };
    return { name, domain };
  }

  r.post('/stores', admin, async (req, res) => {
    const v = validate(req.body || {}, true);
    if (v.field) return res.status(400).json({ error: 'invalid', field: v.field });
    const { rows } = await pool.query('insert into stores (client_id, name, shop_domain, shopify_token_enc, signature) values ($1,$2,$3,$4,$5) returning id',
      [req.user.client_id, v.name, v.domain, encrypt(String(req.body.shopifyToken)), String(req.body.signature || '')]);
    res.status(201).json({ id: rows[0].id });
  });

  r.patch('/stores/:id', admin, async (req, res) => {
    const v = validate(req.body || {}, false);
    if (v.field) return res.status(400).json({ error: 'invalid', field: v.field });
    const { rowCount } = await pool.query(`update stores set name=coalesce($3,name), shop_domain=coalesce($4,shop_domain),
      shopify_token_enc=coalesce($5,shopify_token_enc), signature=coalesce($6,signature) where id=$1 and client_id=$2`,
      [req.params.id, req.user.client_id, v.name ?? null, v.domain ?? null, req.body.shopifyToken ? encrypt(String(req.body.shopifyToken)) : null, req.body.signature ?? null]);
    if (!rowCount) return res.status(404).json({ error: 'not_found' });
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
    const stores = (await listStores(pool, req.user.client_id)).filter((s) => s.shopify_token_enc);
    res.json({ results: await findCustomerOrders(stores, email, shopifyFetch) });
  });
  return r;
}
