import express from 'express';
import crypto from 'node:crypto';
import { parseRaw } from './parse.js';
import { ingestMessage } from './ingest.js';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
export function newInboundKey(name) {
  const slug = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20).replace(/^-+|-+$/g, '') || 'store';
  const rand = Array.from(crypto.randomBytes(6), (b) => ALPHABET[b % ALPHABET.length]).join('');
  return `${slug}-${rand}`;
}

export function forwardAddress(store, env) {
  return env.INBOUND_DOMAIN && store.inbound_key ? `${store.inbound_key}@${String(env.INBOUND_DOMAIN).toLowerCase()}` : null;
}

const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();
const sameSecret = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));

// Receives raw emails posted by the Cloudflare Email Worker (see cloudflare/email-worker.js).
export function inboundRoutes({ pool, env }) {
  const r = express.Router();
  r.post('/email', express.raw({ type: () => true, limit: '30mb' }), async (req, res) => {
    if (!env.INBOUND_DOMAIN || !env.INBOUND_SECRET) return res.status(503).json({ error: 'inbound_disabled' });
    const given = req.get('x-inbound-secret');
    if (!given || !sameSecret(given, env.INBOUND_SECRET)) return res.status(401).json({ error: 'unauthorized' });
    const local = String(req.get('x-envelope-to') || '').trim().toLowerCase().split('@')[0];
    const store = local ? (await pool.query('select * from stores where lower(inbound_key)=$1', [local])).rows[0] : null;
    if (!store) return res.status(404).json({ error: 'unknown_address' });
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body || ''));
    if (!raw.length) return res.status(400).json({ error: 'empty' });

    const providerMessageId = `inbound:${crypto.createHash('sha256').update(raw).digest('hex').slice(0, 40)}`;
    let p;
    try {
      p = await parseRaw(raw);
      const reply = (await pool.query("select address from inboxes where store_id=$1 and provider='forward'", [store.id])).rows[0];
      const out = !!reply && p.from.email.toLowerCase() === reply.address.toLowerCase();
      const result = await ingestMessage(pool, { clientId: store.client_id, storeId: store.id, ...p, direction: out ? 'out' : 'in', providerMessageId });
      return res.json(result);
    } catch (e) {
      // Recorded rather than bounced: the email arrived, it just could not be turned into a ticket.
      await pool.query('insert into failed_messages (client_id, inbox_id, provider_message_id, rfc_message_id, error) values ($1,null,$2,$3,$4)',
        [store.client_id, providerMessageId, p?.rfcMessageId || null, `store ${store.id}: ${String(e.message || e).slice(0, 480)}`]);
      return res.status(202).json({ error: 'not_imported' });
    }
  });
  return r;
}
