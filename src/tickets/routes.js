import { phoneOf } from '../telnyx/phone.js';
import express from 'express';
import { listTickets, countViews, getTicket, normalizeTags, STATUSES, PRIORITIES } from './repo.js';
import { exportHandler } from './export.js';
import { sendReply } from '../mail/send.js';

export function ticketRoutes({ pool, mail, env = {} }) {
  const r = express.Router();

  r.get('/agents', async (req, res) => {
    const { rows } = await pool.query("select id, name, email from users where client_id=$1 and approved and role in ('admin','agent') order by lower(coalesce(nullif(name,''), email))", [req.user.client_id]);
    res.json({ agents: rows.map((u) => ({ id: u.id, name: u.name || u.email })) });
  });

  r.get('/tickets', async (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    res.json(await listTickets(pool, req.user, req.query, { limit: 50, offset: (page - 1) * 50 }));
  });
  r.get('/tickets/counts', async (req, res) => res.json(await countViews(pool, req.user, req.query)));
  r.get('/tickets/export.csv', exportHandler({ pool }));
  r.get('/tickets/:id', async (req, res) => {
    const t = await getTicket(pool, req.user, Number(req.params.id));
    if (!t) return res.status(404).json({ error: 'not_found' });
    // Texts really send when Telnyx is set up, the store has a number and the customer has a phone.
    const phone = (await pool.query('select phone_number from stores where id=$1', [t.ticket.storeId])).rows[0]?.phone_number;
    t.ticket.smsReady = !!(env?.TELNYX_API_KEY && phone && String(t.ticket.customer?.email || '').endsWith('@phone.local'));
    // "Call customer" rings from the browser phone, shown from the store's number.
    const callTo = phoneOf(t.ticket.customer?.email);
    t.ticket.call = env?.TELNYX_API_KEY && env?.TELNYX_CREDENTIAL_CONNECTION_ID && phone && callTo ? { to: callTo, from: phone } : null;
    res.json(t);
  });

  r.patch('/tickets/:id', async (req, res) => {
    const id = Number(req.params.id);
    const own = await pool.query('select 1 from tickets where id=$1 and client_id=$2', [id, req.user.client_id]);
    if (!own.rowCount) return res.status(404).json({ error: 'not_found' });
    const b = req.body || {};
    const sets = []; const vals = [id];
    const set = (col, v) => { vals.push(v); sets.push(`${col}=$${vals.length}`); };
    if (b.status !== undefined) { if (!STATUSES.includes(b.status)) return res.status(400).json({ error: 'invalid', field: 'status' }); set('status', b.status); }
    if (b.priority !== undefined) { if (!PRIORITIES.includes(b.priority)) return res.status(400).json({ error: 'invalid', field: 'priority' }); set('priority', b.priority); }
    if (b.assigneeId !== undefined) {
      if (b.assigneeId !== null) {
        const u = await pool.query("select 1 from users where id=$1 and client_id=$2 and approved and role in ('admin','agent')", [b.assigneeId, req.user.client_id]);
        if (!u.rowCount) return res.status(400).json({ error: 'invalid', field: 'assigneeId' });
      }
      set('assignee_id', b.assigneeId);
    }
    if (b.tags !== undefined) set('tags', normalizeTags(b.tags));
    if (b.folderId !== undefined) {
      if (b.folderId !== null) {
        const f = await pool.query('select 1 from folders where id=$1 and client_id=$2', [Number(b.folderId), req.user.client_id]);
        if (!f.rowCount) return res.status(400).json({ error: 'invalid', field: 'folderId' });
      }
      set('folder_id', b.folderId === null ? null : Number(b.folderId));
    }
    if (sets.length) await pool.query(`update tickets set ${sets.join(', ')}, updated_at=now() where id=$1`, vals);
    res.json((await getTicket(pool, req.user, id)).ticket);
  });

  r.post('/tickets/:id/notes', async (req, res) => {
    const body = String(req.body?.body || '').trim();
    if (!body) return res.status(400).json({ error: 'invalid', field: 'body' });
    const own = await pool.query('select 1 from tickets where id=$1 and client_id=$2', [req.params.id, req.user.client_id]);
    if (!own.rowCount) return res.status(404).json({ error: 'not_found' });
    const { rows } = await pool.query('insert into notes (client_id, ticket_id, author_id, body) values ($1,$2,$3,$4) returning id', [req.user.client_id, req.params.id, req.user.id, body.slice(0, 20000)]);
    res.status(201).json({ id: rows[0].id });
  });

  r.post('/tickets/:id/log', async (req, res) => {
    const text = String(req.body?.text || '').trim();
    if (!text) return res.status(400).json({ error: 'invalid', field: 'text' });
    const t = (await pool.query("select id from tickets where id=$1 and client_id=$2", [req.params.id, req.user.client_id])).rows[0];
    if (!t) return res.status(404).json({ error: 'not_found' });
    const dir = req.body?.direction === 'out' ? 'out' : 'in';
    const channel = req.body?.channel ?? null;
    if (channel !== null && !['chat', 'sms', 'call', 'email'].includes(channel)) return res.status(400).json({ error: 'invalid', field: 'channel' });
    const { rows } = await pool.query("insert into messages (client_id, ticket_id, direction, body_text, sent_by, mode, channel) values ($1,$2,$3,$4,$5,'logged',$6) returning id", [req.user.client_id, t.id, dir, text.slice(0, 100000), req.user.id, channel]);
    await pool.query("update tickets set last_message_at=now(), updated_at=now(), status=case when $2='in' then 'open' else status end where id=$1", [t.id, dir]);
    res.status(201).json({ id: rows[0].id });
  });

  r.post('/tickets', async (req, res) => {
    const b = req.body || {};
    if (b.channel === 'email') return newEmailTicket(req, res);
    if (!['call', 'chat', 'sms'].includes(b.channel)) return res.status(400).json({ error: 'invalid', field: 'channel' });
    const text = String(b.text || '').trim();
    if (!text) return res.status(400).json({ error: 'invalid', field: 'text' });
    const store = await pool.query('select id from stores where id=$1 and client_id=$2', [b.storeId, req.user.client_id]);
    if (!store.rowCount) return res.status(400).json({ error: 'invalid', field: 'storeId' });
    const contact = String(b.contact || '').trim();
    const email = /@/.test(contact) ? contact.toLowerCase() : `${contact.replace(/[^\d+]/g, '') || 'unknown-' + Date.now()}@phone.local`;
    const cust = await pool.query(`insert into customers (client_id, email, name) values ($1,$2,$3)
      on conflict (client_id, lower(email)) do update set name=case when customers.name='' then excluded.name else customers.name end returning id`,
      [req.user.client_id, email, String(b.customerName || '').trim()]);
    const t = await pool.query(`insert into tickets (client_id, store_id, customer_id, channel, subject, assignee_id) values ($1,$2,$3,$4,$5,$6) returning id`,
      [req.user.client_id, b.storeId, cust.rows[0].id, b.channel, String(b.subject || '').trim().slice(0, 500) || '(no subject)', req.user.id]);
    await pool.query(`insert into messages (client_id, ticket_id, direction, from_addr, body_text, sent_by, mode) values ($1,$2,$3,$4,$5,$6,'logged')`,
      [req.user.client_id, t.rows[0].id, b.direction === 'out' ? 'out' : 'in', contact, text, req.user.id]);
    res.status(201).json({ id: t.rows[0].id });
  });

  // New outgoing email: creates the ticket and sends (or, in test mode, drafts) the first message from the store's inbox.
  async function newEmailTicket(req, res) {
    const b = req.body;
    const email = String(b.contact || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'invalid', field: 'contact' });
    const subject = String(b.subject || '').trim().slice(0, 500);
    if (!subject) return res.status(400).json({ error: 'invalid', field: 'subject' });
    const text = String(b.text || '').trim();
    if (!text) return res.status(400).json({ error: 'invalid', field: 'text' });
    const store = await pool.query('select s.id, i.id inbox_id from stores s left join inboxes i on i.store_id=s.id where s.id=$1 and s.client_id=$2', [b.storeId, req.user.client_id]);
    if (!store.rowCount) return res.status(400).json({ error: 'invalid', field: 'storeId' });
    if (!store.rows[0].inbox_id) return res.status(409).json({ error: 'no_inbox' });
    const cust = await pool.query(`insert into customers (client_id, email, name) values ($1,$2,$3)
      on conflict (client_id, lower(email)) do update set name=case when customers.name='' then excluded.name else customers.name end returning id`,
      [req.user.client_id, email, String(b.customerName || '').trim()]);
    const t = await pool.query("insert into tickets (client_id, store_id, customer_id, channel, subject, assignee_id) values ($1,$2,$3,'email',$4,$5) returning id",
      [req.user.client_id, b.storeId, cust.rows[0].id, subject, req.user.id]);
    try {
      await sendReply({ pool, mail, env }, { ticketId: t.rows[0].id, userId: req.user.id, body: text, clientId: req.user.client_id, newThread: true });
    } catch (e) {
      await pool.query('delete from tickets where id=$1', [t.rows[0].id]);
      console.error('new email ticket: send failed', e.message);
      return res.status(502).json({ error: 'send_failed' });
    }
    res.status(201).json({ id: t.rows[0].id });
  }
  return r;
}
