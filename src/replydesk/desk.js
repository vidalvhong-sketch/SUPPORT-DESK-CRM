import express from 'express';
import { requireRole } from '../auth/middleware.js';
import { findCustomerOrders, hasShopify } from '../integrations/shopify.js';
import { listStores } from '../integrations/stores.js';
import { orderFacts } from './facts.js';
import { buildReplyPrompt, splitChecks, KINDS, LENGTHS } from './prompt.js';
import { splitQuoted } from '../../public/js/dom.js';

const TEAM = requireRole('admin', 'agent');
const clip = (s, n) => String(s ?? '').trim().slice(0, n);
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || '';

// Virtuality CRM Reply Desk: a full page that writes a reply from the whole ticket conversation, the store's policies,
// the team's saved rules and past replies. Opened from a ticket (prefilled) or on its own (paste a message).
export function replyDeskPageRoutes({ pool, ai, aiReady, shopifyFetch, now = () => new Date() }) {
  const r = express.Router();

  async function ticketData(clientId, ticketId) {
    const t = (await pool.query(`select t.id, t.number, t.subject, t.channel, t.store_id, s.name store_name, c.email, c.name customer_name
      from tickets t left join stores s on s.id=t.store_id left join customers c on c.id=t.customer_id where t.id=$1 and t.client_id=$2`, [ticketId, clientId])).rows[0];
    if (!t) return null;
    const msgs = (await pool.query(`select m.direction, m.body_text, m.created_at, u.name agent from messages m left join users u on u.id=m.sent_by
      where m.ticket_id=$1 and m.kind='message' order by m.created_at, m.id`, [t.id])).rows;
    const thread = msgs.map((m) => ({ direction: m.direction, at: m.created_at, who: m.direction === 'in' ? (t.customer_name || 'Customer') : (m.agent || 'Us'), body: splitQuoted(m.body_text).main.slice(0, 6000) }));
    return { t, thread: thread.slice(-30) };
  }
  const policiesFor = async (storeId) => (storeId ? (await pool.query('select section, body from policies where store_id=$1 order by id', [storeId])).rows : []);
  const rulesFor = async (clientId, storeId) => (await pool.query('select id, store_id, text, created_at from reply_rules where client_id=$1 and (store_id is null or store_id=$2) order by created_at desc, id desc limit 60', [clientId, storeId || null])).rows;
  const examplesFor = async (clientId, storeId) => (await pool.query('select customer_text, reply_text from reply_examples where client_id=$1 and (store_id is null or store_id=$2) order by created_at desc, id desc limit 5', [clientId, storeId || null])).rows;

  r.get('/reply-desk/context', async (req, res) => {
    const d = await ticketData(req.user.client_id, Number(req.query.ticketId));
    if (!d) return res.status(404).json({ error: 'not_found' });
    const lastIn = [...d.thread].reverse().find((m) => m.direction === 'in');
    const lastOut = [...d.thread].reverse().find((m) => m.direction === 'out');
    res.json({
      ticket: { id: d.t.id, number: d.t.number, subject: d.t.subject, channel: d.t.channel, storeId: d.t.store_id, storeName: d.t.store_name },
      customerName: firstName(d.t.customer_name), customerEmail: d.t.email && !d.t.email.endsWith('@phone.local') ? d.t.email : '',
      customerMessage: lastIn?.body || '', previousReply: lastOut?.body || '',
      thread: d.thread.map(({ direction, at, who, body }) => ({ direction, at, who, body })),
      policies: await policiesFor(d.t.store_id), aiReady,
    });
  });

  r.post('/reply-desk/generate', TEAM, async (req, res) => {
    const b = req.body || {};
    const message = clip(b.message, 20000);
    if (!message) return res.status(400).json({ error: 'invalid', field: 'message' });
    if (!aiReady) return res.status(503).json({ error: 'ai_not_configured' });
    let storeId = b.storeId ? Number(b.storeId) : null; let thread = []; let facts = null; let storeName = '';
    if (b.ticketId) {
      const d = await ticketData(req.user.client_id, Number(b.ticketId));
      if (!d) return res.status(404).json({ error: 'not_found' });
      storeId = d.t.store_id; storeName = d.t.store_name; thread = d.thread;
      if (d.t.email && !d.t.email.endsWith('@phone.local')) {
        try {
          const stores = (await listStores(pool, req.user.client_id)).filter(hasShopify);
          facts = stores.length ? orderFacts(await findCustomerOrders(stores, d.t.email, shopifyFetch), storeId, now()) : null;
        } catch { facts = null; }
      }
    }
    if (storeId && !storeName) {
      const s = (await pool.query('select name from stores where id=$1 and client_id=$2', [storeId, req.user.client_id])).rows[0];
      if (!s) return res.status(400).json({ error: 'invalid', field: 'storeId' });
      storeName = s.name;
    }
    const prompt = buildReplyPrompt({
      store: storeName, agent: firstName(req.user.name) || req.user.name, kind: KINDS.includes(b.kind) ? b.kind : 'email', length: LENGTHS.includes(b.length) ? b.length : 'normal',
      policies: await policiesFor(storeId), rules: await rulesFor(req.user.client_id, storeId), examples: await examplesFor(req.user.client_id, storeId),
      facts, thread, previous: clip(b.previous, 8000), note: clip(b.note, 4000), name: clip(b.name, 80), message,
    });
    try {
      const out = await ai.complete({ system: 'You are an expert customer support writer. Follow the rules exactly. Plain text only.', prompt, json: false, maxTokens: 1500 });
      res.json(splitChecks(out));
    } catch (e) {
      console.error('reply desk generate failed', e.message);
      res.status(502).json({ error: 'ai_failed' });
    }
  });

  r.get('/reply-desk/rules', async (req, res) => {
    const rows = await rulesFor(req.user.client_id, req.query.storeId ? Number(req.query.storeId) : null);
    res.json({ rules: rows.map((x) => ({ id: x.id, storeId: x.store_id, text: x.text, createdAt: x.created_at })) });
  });
  r.post('/reply-desk/rules', TEAM, async (req, res) => {
    const text = clip(req.body?.text, 1000);
    if (!text) return res.status(400).json({ error: 'invalid', field: 'text' });
    const storeId = req.body?.storeId ? Number(req.body.storeId) : null;
    const { rows } = await pool.query('insert into reply_rules (client_id, store_id, text, created_by) values ($1,$2,$3,$4) returning id', [req.user.client_id, storeId, text, req.user.id]);
    res.status(201).json({ id: rows[0].id });
  });
  r.delete('/reply-desk/rules/:id', TEAM, async (req, res) => {
    const { rowCount } = await pool.query('delete from reply_rules where id=$1 and client_id=$2', [Number(req.params.id), req.user.client_id]);
    res.status(rowCount ? 204 : 404).end();
  });

  r.get('/reply-desk/examples', async (req, res) => {
    const storeId = req.query.storeId ? Number(req.query.storeId) : null;
    const { rows } = await pool.query('select count(*)::int n from reply_examples where client_id=$1 and (store_id is null or store_id=$2)', [req.user.client_id, storeId]);
    res.json({ count: rows[0].n });
  });
  r.post('/reply-desk/examples', TEAM, async (req, res) => {
    const customer = clip(req.body?.customer, 6000); const reply = clip(req.body?.reply, 6000);
    if (!customer || !reply) return res.status(400).json({ error: 'invalid' });
    await pool.query('insert into reply_examples (client_id, store_id, customer_text, reply_text, created_by) values ($1,$2,$3,$4,$5)',
      [req.user.client_id, req.body?.storeId ? Number(req.body.storeId) : null, customer, reply, req.user.id]);
    res.status(201).json({ ok: true });
  });

  // One policy section at a time, from the desk's "Add store policy" button. Same name (any case) updates it.
  r.post('/stores/:id/policies/section', requireRole('admin'), async (req, res) => {
    const section = clip(req.body?.section, 80); const body = clip(req.body?.body, 20000);
    if (!section || !body) return res.status(400).json({ error: 'invalid' });
    const store = await pool.query('select 1 from stores where id=$1 and client_id=$2', [req.params.id, req.user.client_id]);
    if (!store.rowCount) return res.status(404).json({ error: 'not_found' });
    const up = await pool.query('update policies set body=$3 where store_id=$1 and lower(section)=lower($2) returning id', [req.params.id, section, body]);
    if (up.rowCount) return res.status(200).json({ ok: true, updated: true });
    await pool.query('insert into policies (client_id, store_id, section, body) values ($1,$2,$3,$4)', [req.user.client_id, req.params.id, section, body]);
    res.status(201).json({ ok: true });
  });
  return r;
}
