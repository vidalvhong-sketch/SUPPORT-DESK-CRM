import express from 'express';
import { requireRole } from '../auth/middleware.js';
import { findCustomerOrders, hasShopify } from '../integrations/shopify.js';
import { listStores } from '../integrations/stores.js';
import { orderFacts } from './facts.js';
import { getGuidance, getDraft, reviewReply } from './ai.js';

export function replyDeskRoutes({ pool, ai, shopifyFetch, now = () => new Date() }) {
  const r = express.Router();

  r.get('/stores/:id/policies', async (req, res) => {
    const { rows } = await pool.query('select section, body from policies where store_id=$1 and client_id=$2 order by id', [req.params.id, req.user.client_id]);
    res.json({ sections: rows });
  });
  r.put('/stores/:id/policies', requireRole('admin'), async (req, res) => {
    const sections = Array.isArray(req.body?.sections) ? req.body.sections : null;
    if (!sections || sections.some((s) => !s || !String(s.section || '').trim())) return res.status(400).json({ error: 'invalid', field: 'sections' });
    const store = await pool.query('select 1 from stores where id=$1 and client_id=$2', [req.params.id, req.user.client_id]);
    if (!store.rowCount) return res.status(404).json({ error: 'not_found' });
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query('delete from policies where store_id=$1', [req.params.id]);
      for (const s of sections) await client.query('insert into policies (client_id, store_id, section, body) values ($1,$2,$3,$4)', [req.user.client_id, req.params.id, String(s.section).trim().slice(0, 80), String(s.body || '')]);
      await client.query('commit');
    } catch (e) { await client.query('rollback'); throw e; } finally { client.release(); }
    res.json({ ok: true });
  });

  async function context(req) {
    const t = (await pool.query(`select t.id, t.store_id, s.name store_name, c.email, c.name customer_name from tickets t
      left join stores s on s.id=t.store_id left join customers c on c.id=t.customer_id where t.id=$1 and t.client_id=$2`, [req.params.id, req.user.client_id])).rows[0];
    if (!t) return null;
    const m = (await pool.query("select body_text from messages where ticket_id=$1 order by (direction='in') desc, created_at desc, id desc limit 1", [t.id])).rows[0];
    const policies = (await pool.query('select section, body from policies where store_id=$1 order by id', [t.store_id])).rows;
    const stores = (await listStores(pool, req.user.client_id)).filter(hasShopify);
    const results = t.email && !t.email.endsWith('@phone.local') ? await findCustomerOrders(stores, t.email, shopifyFetch) : [];
    const facts = orderFacts(results, t.store_id, now());
    return { t, policies, facts, customerMessage: m?.body_text || '' };
  }

  r.post('/tickets/:id/guidance', async (req, res) => {
    const c = await context(req);
    if (!c) return res.status(404).json({ error: 'not_found' });
    const guidance = await getGuidance(ai, { storeName: c.t.store_name, policies: c.policies, facts: c.facts, customerMessage: c.customerMessage });
    await pool.query("insert into policy_checks (client_id, ticket_id, kind, input, result, created_by) values ($1,$2,'guidance',$3,$4,$5)",
      [req.user.client_id, c.t.id, { facts: c.facts }, guidance, req.user.id]);
    res.json({ facts: c.facts, guidance });
  });

  r.post('/tickets/:id/qa', async (req, res) => {
    const reply = String(req.body?.body || '').trim();
    if (!reply) return res.status(400).json({ error: 'empty' });
    const c = await context(req);
    if (!c) return res.status(404).json({ error: 'not_found' });
    let qa;
    try { qa = await reviewReply(ai, { storeName: c.t.store_name, policies: c.policies, facts: c.facts, customerMessage: c.customerMessage, reply }); }
    catch (e) { console.error('reply QA failed', e.message); qa = { verdict: 'unavailable', issues: [], summary: 'The AI check is not available right now.' }; }
    const { rows } = await pool.query("insert into policy_checks (client_id, ticket_id, kind, input, result, created_by) values ($1,$2,'qa',$3,$4,$5) returning id",
      [req.user.client_id, c.t.id, { reply, facts: c.facts }, qa, req.user.id]);
    res.json({ checkId: rows[0].id, qa });
  });

  r.post('/tickets/:id/draft', async (req, res) => {
    const c = await context(req);
    if (!c) return res.status(404).json({ error: 'not_found' });
    const guidance = await getGuidance(ai, { storeName: c.t.store_name, policies: c.policies, facts: c.facts, customerMessage: c.customerMessage });
    const text = await getDraft(ai, { storeName: c.t.store_name, policies: c.policies, facts: c.facts, guidance, customerMessage: c.customerMessage,
      customerFirstName: String(c.t.customer_name || '').trim().split(/\s+/)[0], agentName: req.user.name });
    res.json({ text });
  });
  return r;
}
