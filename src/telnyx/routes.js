import express from 'express';
import { requireRole } from '../auth/middleware.js';
import { verifyTelnyx, telnyxApi } from './client.js';
import { toE164, phoneEmail, phoneOf } from './phone.js';

// Public webhook for Telnyx (texts now, calls next). Mounted before the JSON parser: the signature covers the raw body.
export function telnyxWebhookRoutes({ pool, env, handlers = {} }) {
  const r = express.Router();
  r.post('/webhook', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    if (!verifyTelnyx({ raw, timestamp: req.get('telnyx-timestamp'), signature: req.get('telnyx-signature-ed25519'), publicKey: env.TELNYX_PUBLIC_KEY })) return res.status(401).json({ error: 'bad_signature' });
    let event;
    try { event = JSON.parse(raw.toString('utf8')); } catch { return res.status(400).json({ error: 'bad_json' }); }
    const type = event?.data?.event_type;
    try {
      if (type === 'message.received') await smsIn(pool, event.data.payload || {});
      else if (handlers[type]) await handlers[type](event.data.payload || {}, event);
    } catch (e) { console.error('telnyx webhook failed', type, e.message); return res.status(500).json({ error: 'failed' }); }
    res.json({ ok: true });
  });
  return r;
}

async function storeByNumber(pool, number) {
  const e = toE164(number);
  return e ? (await pool.query('select * from stores where phone_number=$1', [e])).rows[0] : null;
}

async function customerByPhone(pool, clientId, number) {
  const e = toE164(number) || String(number || '').trim();
  const { rows } = await pool.query(`insert into customers (client_id, email, name) values ($1,$2,'')
    on conflict (client_id, lower(email)) do update set email=customers.email returning id`, [clientId, phoneEmail(e)]);
  return rows[0].id;
}

// An incoming text joins the customer's latest SMS ticket for that store (reopening it), or starts a new one.
async function smsIn(pool, p) {
  const store = await storeByNumber(pool, p.to?.[0]?.phone_number);
  if (!store) return; // not one of our stores' numbers: accept and ignore
  const from = toE164(p.from?.phone_number) || p.from?.phone_number;
  const customerId = await customerByPhone(pool, store.client_id, from);
  const media = (p.media || []).map((m) => m.url).filter(Boolean);
  const text = [String(p.text || '').trim(), ...media.map((u) => `📎 ${u}`)].filter(Boolean).join('\n') || '(empty message)';
  let t = (await pool.query(`select id from tickets where client_id=$1 and store_id=$2 and customer_id=$3 and channel='sms'
    and coalesce(closed_at, now()) > now() - interval '30 days' order by last_message_at desc nulls last, id desc limit 1`, [store.client_id, store.id, customerId])).rows[0];
  if (!t) {
    t = (await pool.query("insert into tickets (client_id, store_id, customer_id, channel, subject) values ($1,$2,$3,'sms',$4) returning id",
      [store.client_id, store.id, customerId, (String(p.text || '').split('\n')[0] || 'Text message').slice(0, 80)])).rows[0];
  }
  await pool.query("insert into messages (client_id, ticket_id, direction, from_addr, body_text, mode, channel, provider_message_id) values ($1,$2,'in',$3,$4,'received','sms',$5) on conflict do nothing",
    [store.client_id, t.id, from, text.slice(0, 20000), p.id ? `telnyx:${p.id}` : null]);
  await pool.query("update tickets set last_message_at=now(), updated_at=now(), status='open', closed_at=null where id=$1", [t.id]);
}

// Logged-in routes: send a text from a ticket; set a store's number.
export function telnyxAppRoutes({ pool, env, telnyxFetch }) {
  const r = express.Router();
  const api = () => telnyxApi({ apiKey: env.TELNYX_API_KEY, fetchImpl: telnyxFetch || fetch });

  r.post('/tickets/:id/sms', requireRole('admin', 'agent'), async (req, res) => {
    const text = String(req.body?.text || '').trim();
    if (!text) return res.status(400).json({ error: 'invalid', field: 'text' });
    const t = (await pool.query(`select t.id, s.phone_number store_phone, c.email from tickets t left join stores s on s.id=t.store_id left join customers c on c.id=t.customer_id
      where t.id=$1 and t.client_id=$2`, [Number(req.params.id), req.user.client_id])).rows[0];
    if (!t) return res.status(404).json({ error: 'not_found' });
    const to = phoneOf(t.email);
    if (!env.TELNYX_API_KEY || !t.store_phone || !to) return res.status(409).json({ error: 'sms_not_set_up' });
    let out;
    try {
      const body = { from: t.store_phone, to, text: text.slice(0, 1600) };
      if (env.TELNYX_MESSAGING_PROFILE_ID) body.messaging_profile_id = env.TELNYX_MESSAGING_PROFILE_ID;
      out = await api().call('POST', '/v2/messages', body);
    } catch (e) {
      console.error('telnyx sms send failed', e.message);
      return res.status(502).json({ error: 'send_failed', detail: e.message });
    }
    const { rows } = await pool.query(`insert into messages (client_id, ticket_id, direction, from_addr, to_addr, body_text, sent_by, mode, channel, provider_message_id)
      values ($1,$2,'out',$3,$4,$5,$6,'sent','sms',$7) returning id`, [req.user.client_id, t.id, t.store_phone, to, text, req.user.id, out?.data?.id ? `telnyx:${out.data.id}` : null]);
    await pool.query("update tickets set last_message_at=now(), updated_at=now(), status='pending' where id=$1", [t.id]);
    res.status(201).json({ id: rows[0].id });
  });

  r.put('/stores/:id/phone', requireRole('admin'), async (req, res) => {
    const e = toE164(req.body?.phoneNumber);
    if (e === undefined) return res.status(400).json({ error: 'invalid', field: 'phoneNumber' });
    try {
      const { rows } = await pool.query('update stores set phone_number=$3 where id=$1 and client_id=$2 returning phone_number', [Number(req.params.id), req.user.client_id, e]);
      if (!rows[0]) return res.status(404).json({ error: 'not_found' });
      res.json({ phoneNumber: rows[0].phone_number });
    } catch (x) { if (x.code === '23505') return res.status(409).json({ error: 'exists' }); throw x; }
  });
  return r;
}
