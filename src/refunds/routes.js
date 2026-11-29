import express from 'express';

export const REFUND_TYPES = ['refund', 'store_credit'];
export const REFUND_REASONS = ['damaged', 'not_received', 'wrong_item', 'late_delivery', 'quality', 'changed_mind', 'subscription', 'goodwill', 'other'];
const MONEY = /^\d+(\.\d{1,2})?$/;
const who = "coalesce(nullif(u.name, ''), u.email)";
const byCurrency = (rows) => Object.fromEntries(rows.map((r) => [r.currency, Number(r.sum)]));

// Refunds on a ticket. Everyone signed in can see them; admins and agents add them (writersOnly guards POST/DELETE).
export function refundRoutes({ pool }) {
  const r = express.Router();
  const ticketOf = async (req) => (await pool.query('select id from tickets where id=$1 and client_id=$2', [Number(req.params.id), req.user.client_id])).rows[0];

  r.get('/tickets/:id/refunds', async (req, res) => {
    const t = await ticketOf(req);
    if (!t) return res.status(404).json({ error: 'not_found' });
    const { rows } = await pool.query(`select f.id, f.amount::text amount, f.currency, f.type, f.reason, f.order_name "orderName", f.note, f.created_at "createdAt",
        f.created_by "createdById", ${who} "by" from refunds f left join users u on u.id=f.created_by where f.ticket_id=$1 order by f.created_at, f.id`, [t.id]);
    const sums = (await pool.query("select type, currency, sum(amount) sum from refunds where ticket_id=$1 group by type, currency", [t.id])).rows;
    res.json({ refunds: rows, totals: byCurrency(sums.filter((s) => s.type === 'refund')), storeCredit: byCurrency(sums.filter((s) => s.type === 'store_credit')) });
  });

  r.post('/tickets/:id/refunds', async (req, res) => {
    const t = await ticketOf(req);
    if (!t) return res.status(404).json({ error: 'not_found' });
    const b = req.body || {};
    const amount = String(b.amount ?? '').trim();
    if (!MONEY.test(amount) || Number(amount) <= 0 || Number(amount) > 1e9) return res.status(400).json({ error: 'invalid', field: 'amount' });
    const currency = String(b.currency || 'USD').trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) return res.status(400).json({ error: 'invalid', field: 'currency' });
    const type = b.type || 'refund';
    if (!REFUND_TYPES.includes(type)) return res.status(400).json({ error: 'invalid', field: 'type' });
    const reason = b.reason || null;
    if (reason && !REFUND_REASONS.includes(reason)) return res.status(400).json({ error: 'invalid', field: 'reason' });
    const { rows } = await pool.query(`insert into refunds (client_id, ticket_id, amount, currency, type, reason, order_name, note, created_by)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
    [req.user.client_id, t.id, amount, currency, type, reason, String(b.orderName || '').trim().slice(0, 40) || null, String(b.note || '').trim().slice(0, 1000) || null, req.user.id]);
    res.status(201).json({ id: rows[0].id });
  });

  // Fix a mistake: the person who logged it, or an admin.
  r.delete('/refunds/:id', async (req, res) => {
    const { rows } = await pool.query('select f.id, f.created_by from refunds f where f.id=$1 and f.client_id=$2', [Number(req.params.id), req.user.client_id]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    if (req.user.role !== 'admin' && rows[0].created_by !== req.user.id) return res.status(403).json({ error: 'forbidden' });
    await pool.query('delete from refunds where id=$1', [rows[0].id]);
    res.status(204).end();
  });
  return r;
}
