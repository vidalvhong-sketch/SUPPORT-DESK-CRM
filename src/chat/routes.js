import express from 'express';
import crypto from 'node:crypto';
import { requireRole } from '../auth/middleware.js';

const MAX = 2000;
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/;
const hash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const newKey = () => 'chat_' + crypto.randomBytes(12).toString('base64url');
const ONLINE = "work_status='online' and last_seen_at > now() - interval '90 seconds' and role in ('admin','agent')";

// Simple in-memory limiter: per visitor token (or IP before a chat starts).
function limiter({ max, windowMs }) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    list.push(now); hits.set(key, list);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
    return list.length > max;
  };
}

// Public endpoints the chat bubble on a store's website calls (no login; the store's chat key and the visitor token decide access).
export function chatPublicRoutes({ pool }) {
  const r = express.Router();
  const tooMany = limiter({ max: 20, windowMs: 5 * 60 * 1000 });
  const tooManyStarts = limiter({ max: 10, windowMs: 10 * 60 * 1000 });
  r.use((req, res, next) => {
    res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Cache-Control': 'no-store' });
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  });
  const storeByKey = async (key) => (key ? (await pool.query('select s.*, b.accent from stores s left join branding b on b.client_id=s.client_id where s.chat_key=$1 and s.chat_enabled', [String(key)])).rows[0] : null);
  const online = async (clientId) => (await pool.query(`select count(*)::int n from users where client_id=$1 and ${ONLINE}`, [clientId])).rows[0].n > 0;

  r.get('/config', async (req, res) => {
    const s = await storeByKey(req.query.key);
    if (!s) return res.status(404).json({ error: 'not_found' });
    res.json({ store: s.name, greeting: s.chat_greeting, online: await online(s.client_id), color: s.accent || '#0E7C66' });
  });

  r.post('/start', async (req, res) => {
    const b = req.body || {};
    const s = await storeByKey(b.key);
    if (!s) return res.status(404).json({ error: 'not_found' });
    if (tooManyStarts(req.ip)) return res.status(429).json({ error: 'slow_down' });
    const text = String(b.message || '').trim();
    if (!text || text.length > MAX) return res.status(400).json({ error: 'invalid', field: 'message' });
    const email = String(b.email || '').trim().toLowerCase();
    if (email && !EMAIL.test(email)) return res.status(400).json({ error: 'invalid', field: 'email' });
    if (!email && !(await online(s.client_id))) return res.status(400).json({ error: 'invalid', field: 'email' });
    const token = crypto.randomBytes(24).toString('base64url');
    if (b.website) return res.status(201).json({ token }); // honeypot: bots get a token that leads nowhere
    const name = String(b.name || '').trim().slice(0, 80);
    const custEmail = email || `chat-${crypto.randomBytes(6).toString('hex')}@chat.local`;
    const cust = await pool.query(`insert into customers (client_id, email, name) values ($1,$2,$3)
      on conflict (client_id, lower(email)) do update set name=case when customers.name='' then excluded.name else customers.name end returning id`, [s.client_id, custEmail, name]);
    const subject = text.split('\n')[0].slice(0, 80) || 'Chat';
    const t = await pool.query("insert into tickets (client_id, store_id, customer_id, channel, subject) values ($1,$2,$3,'chat',$4) returning id", [s.client_id, s.id, cust.rows[0].id, subject]);
    await pool.query("insert into messages (client_id, ticket_id, direction, from_addr, body_text, mode, channel) values ($1,$2,'in',$3,$4,'received','chat')", [s.client_id, t.rows[0].id, email || name || 'Chat visitor', text]);
    await pool.query('insert into chat_sessions (client_id, store_id, ticket_id, token_hash, page) values ($1,$2,$3,$4,$5)', [s.client_id, s.id, t.rows[0].id, hash(token), String(b.page || '').slice(0, 500) || null]);
    res.status(201).json({ token });
  });

  const session = async (token) => (token ? (await pool.query('select * from chat_sessions where token_hash=$1', [hash(token)])).rows[0] : null);

  r.get('/messages', async (req, res) => {
    const cs = await session(req.query.token);
    if (!cs) return res.status(404).json({ error: 'not_found' });
    await pool.query('update chat_sessions set last_seen_at=now() where id=$1', [cs.id]);
    const after = Number(req.query.after) || 0;
    const { rows } = await pool.query(`select m.id, m.direction, m.body_text, m.created_at, u.name from messages m left join users u on u.id=m.sent_by
      where m.ticket_id=$1 and m.kind='message' and m.id > $2 and (m.direction='in' or m.channel='chat') order by m.id limit 200`, [cs.ticket_id, after]);
    res.json({
      messages: rows.map((m) => ({ id: m.id, from: m.direction === 'in' ? 'you' : 'agent', text: m.body_text, at: m.created_at, name: m.direction === 'out' ? String(m.name || '').split(/\s+/)[0] || 'Support' : null })),
      online: await online(cs.client_id),
    });
  });

  r.post('/messages', async (req, res) => {
    const cs = await session(req.body?.token);
    if (!cs) return res.status(404).json({ error: 'not_found' });
    if (tooMany(cs.token_hash)) return res.status(429).json({ error: 'slow_down' });
    const text = String(req.body?.text || '').trim();
    if (!text || text.length > MAX) return res.status(400).json({ error: 'invalid', field: 'text' });
    const { rows } = await pool.query("insert into messages (client_id, ticket_id, direction, body_text, mode, channel) values ($1,$2,'in',$3,'received','chat') returning id", [cs.client_id, cs.ticket_id, text]);
    await pool.query("update tickets set last_message_at=now(), updated_at=now(), status='open', closed_at=null where id=$1", [cs.ticket_id]);
    await pool.query('update chat_sessions set last_seen_at=now() where id=$1', [cs.id]);
    res.status(201).json({ id: rows[0].id });
  });
  return r;
}

// Admin settings for the bubble, per store.
export function chatAdminRoutes({ pool, env }) {
  const r = express.Router();
  const ADMIN = requireRole('admin');
  // The desk's public address: PUBLIC_URL, or the address the admin is using right now.
  const base = (req) => String(env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  const view = (s, req) => ({ enabled: s.chat_enabled, greeting: s.chat_greeting, key: s.chat_key, snippet: s.chat_key ? `<script src="${base(req)}/chat/widget.js" data-key="${s.chat_key}" async></script>` : null });
  const load = async (req) => (await pool.query('select * from stores where id=$1 and client_id=$2', [Number(req.params.id), req.user.client_id])).rows[0];
  r.get('/stores/:id/chat', ADMIN, async (req, res) => { const s = await load(req); if (!s) return res.status(404).json({ error: 'not_found' }); res.json(view(s, req)); });
  r.put('/stores/:id/chat', ADMIN, async (req, res) => {
    const s = await load(req);
    if (!s) return res.status(404).json({ error: 'not_found' });
    const enabled = req.body?.enabled === undefined ? s.chat_enabled : req.body.enabled === true || req.body.enabled === 'true';
    const greeting = req.body?.greeting === undefined ? s.chat_greeting : String(req.body.greeting).trim().slice(0, 300);
    const { rows } = await pool.query('update stores set chat_enabled=$2, chat_greeting=$3, chat_key=coalesce(chat_key, $4) where id=$1 returning *', [s.id, enabled, greeting, newKey()]);
    res.json(view(rows[0], req));
  });
  r.post('/stores/:id/chat/new-key', ADMIN, async (req, res) => {
    const { rows } = await pool.query('update stores set chat_key=$3 where id=$1 and client_id=$2 returning *', [Number(req.params.id), req.user.client_id, newKey()]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    res.json(view(rows[0], req));
  });
  return r;
}
