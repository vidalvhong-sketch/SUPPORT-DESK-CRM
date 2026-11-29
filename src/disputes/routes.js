import express from 'express';
import { requireRole } from '../auth/middleware.js';

export const DISPUTE_STATUSES = ['new', 'pending_docs', 'docs_submitted', 'under_review', 'won', 'lost', 'accepted'];
export const FINAL = ['won', 'lost', 'accepted'];
export const REASONS = ['fraud', 'not_received', 'not_as_described', 'duplicate', 'subscription', 'credit_not_processed', 'other'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const who = "coalesce(nullif(u.name, ''), u.email)";

// Chargeback cases on tickets. Everyone signed in can read them; only admins and the chargeback team change them.
export function disputeRoutes({ pool }) {
  const r = express.Router();
  const editors = requireRole('admin', 'chargeback');

  const ticketOf = async (req) => (await pool.query('select id from tickets where id=$1 and client_id=$2', [Number(req.params.id), req.user.client_id])).rows[0];
  const caseOf = async (ticketId) => (await pool.query(`select d.id, d.status, d.amount::text amount, d.amount_won::text "amountWon", d.amount_lost::text "amountLost", d.currency, d.reason, to_char(d.due_date, 'YYYY-MM-DD') "dueDate",
      d.order_name "orderName", d.outcome_at "outcomeAt", d.created_at "createdAt", d.updated_at "updatedAt", ${who} "updatedBy"
    from dispute_cases d left join users u on u.id=d.updated_by where d.ticket_id=$1`, [ticketId])).rows[0] || null;

  // Opens a case if the ticket has none; a new case starts in `status` with one history entry.
  async function ensureCase(db, req, ticketId, status = 'new') {
    const { rows } = await db.query(`insert into dispute_cases (client_id, ticket_id, status, updated_by, outcome_at) values ($1,$2,$3,$4, case when $3 = any($5::text[]) then now() end)
      on conflict (ticket_id) do nothing returning id`, [req.user.client_id, ticketId, status, req.user.id, FINAL]);
    if (rows[0]) await db.query('insert into dispute_events (client_id, case_id, from_status, to_status, by_id) values ($1,$2,null,$3,$4)', [req.user.client_id, rows[0].id, status, req.user.id]);
    return (await db.query('select * from dispute_cases where ticket_id=$1', [ticketId])).rows[0];
  }

  r.get('/tickets/:id/dispute', async (req, res) => {
    const t = await ticketOf(req);
    if (!t) return res.status(404).json({ error: 'not_found' });
    const dispute = await caseOf(t.id);
    if (!dispute) return res.json({ dispute: null, notes: [], events: [] });
    const notes = (await pool.query(`select n.id, n.body, n.created_at "createdAt", ${who} author from dispute_notes n left join users u on u.id=n.author_id where n.case_id=$1 order by n.created_at, n.id`, [dispute.id])).rows;
    const events = (await pool.query(`select e.from_status "from", e.to_status "to", e.created_at at, ${who} "by" from dispute_events e left join users u on u.id=e.by_id where e.case_id=$1 order by e.created_at, e.id`, [dispute.id])).rows;
    res.json({ dispute, notes, events });
  });

  r.put('/tickets/:id/dispute', editors, async (req, res) => {
    const t = await ticketOf(req);
    if (!t) return res.status(404).json({ error: 'not_found' });
    const b = req.body || {};
    const sets = []; const vals = [];
    const set = (col, v) => { vals.push(v); sets.push(`${col}=$${vals.length + 1}`); };
    if (b.status !== undefined) { if (!DISPUTE_STATUSES.includes(b.status)) return res.status(400).json({ error: 'invalid', field: 'status' }); }
    if (b.reason !== undefined && b.reason !== null && b.reason !== '') { if (!REASONS.includes(b.reason)) return res.status(400).json({ error: 'invalid', field: 'reason' }); }
    if (b.amount !== undefined && b.amount !== null && b.amount !== '') {
      const a = Number(b.amount);
      if (!/^\d+(\.\d{1,2})?$/.test(String(b.amount).trim()) || !Number.isFinite(a) || a < 0 || a > 1e9) return res.status(400).json({ error: 'invalid', field: 'amount' });
    }
    for (const k of ['amountWon', 'amountLost']) {
      const v = b[k];
      if (v !== undefined && v !== null && v !== '' && (!/^\d+(\.\d{1,2})?$/.test(String(v).trim()) || Number(v) > 1e9)) return res.status(400).json({ error: 'invalid', field: k });
    }
    if (b.currency !== undefined && b.currency !== null && b.currency !== '' && !/^[A-Z]{3}$/.test(String(b.currency))) return res.status(400).json({ error: 'invalid', field: 'currency' });
    if (b.dueDate !== undefined && b.dueDate !== null && b.dueDate !== '' && (!DAY.test(String(b.dueDate)) || Number.isNaN(Date.parse(b.dueDate)))) return res.status(400).json({ error: 'invalid', field: 'dueDate' });

    const client = await pool.connect();
    try {
      await client.query('begin');
      const before = await ensureCase(client, req, t.id, b.status || 'new');
      const blank = (v) => (v === '' || v === null ? null : v);
      if (b.amount !== undefined) set('amount', blank(b.amount));
      if (b.currency !== undefined) set('currency', blank(b.currency));
      if (b.reason !== undefined) set('reason', blank(b.reason));
      if (b.dueDate !== undefined) set('due_date', blank(b.dueDate));
      if (b.amountWon !== undefined) set('amount_won', blank(b.amountWon));
      if (b.amountLost !== undefined) set('amount_lost', blank(b.amountLost));
      if (b.orderName !== undefined) set('order_name', blank(String(b.orderName ?? '').trim().slice(0, 40)));
      if (b.status !== undefined && b.status !== before.status) {
        set('status', b.status);
        sets.push(FINAL.includes(b.status) ? 'outcome_at=now()' : 'outcome_at=null');
        await client.query('insert into dispute_events (client_id, case_id, from_status, to_status, by_id) values ($1,$2,$3,$4,$5)', [req.user.client_id, before.id, before.status, b.status, req.user.id]);
      }
      set('updated_by', req.user.id);
      await client.query(`update dispute_cases set ${sets.join(', ')}, updated_at=now() where id=$1`, [before.id, ...vals]);
      // A result with no amount typed in: won keeps the disputed amount, lost/refunded loses it.
      await client.query(`update dispute_cases set
          amount_won = case when status='won' and amount_won is null then amount else amount_won end,
          amount_lost = case when status in ('lost','accepted') and amount_lost is null then amount else amount_lost end
        where id=$1`, [before.id]);
      await client.query('commit');
    } catch (e) { await client.query('rollback'); throw e; } finally { client.release(); }
    res.json({ dispute: await caseOf(t.id) });
  });

  r.post('/tickets/:id/dispute/notes', editors, async (req, res) => {
    const t = await ticketOf(req);
    if (!t) return res.status(404).json({ error: 'not_found' });
    const body = String(req.body?.body || '').trim();
    if (!body) return res.status(400).json({ error: 'empty' });
    const c = await ensureCase(pool, req, t.id);
    const { rows } = await pool.query('insert into dispute_notes (client_id, case_id, author_id, body) values ($1,$2,$3,$4) returning id', [req.user.client_id, c.id, req.user.id, body.slice(0, 5000)]);
    await pool.query('update dispute_cases set updated_at=now(), updated_by=$2 where id=$1', [c.id, req.user.id]);
    res.status(201).json({ id: rows[0].id });
  });

  r.get('/disputes', async (req, res) => {
    const vals = [req.user.client_id];
    const where = ['d.client_id=$1'];
    if (req.query.status) {
      if (req.query.status === 'open') where.push(`d.status <> all('{${FINAL.join(',')}}')`);
      else if (DISPUTE_STATUSES.includes(req.query.status)) { vals.push(req.query.status); where.push(`d.status=$${vals.length}`); }
      else return res.status(400).json({ error: 'invalid', field: 'status' });
    }
    if (req.query.storeId) { vals.push(Number(req.query.storeId)); where.push(`t.store_id=$${vals.length}`); }
    const { rows } = await pool.query(`select d.ticket_id "ticketId", t.subject, s.name "storeName", c.name customer, c.email, d.status, d.amount::text amount, d.amount_won::text "amountWon", d.amount_lost::text "amountLost", d.currency,
        d.reason, to_char(d.due_date, 'YYYY-MM-DD') "dueDate", d.order_name "orderName", d.updated_at "updatedAt", ${who} "updatedBy",
        (select n.body from dispute_notes n where n.case_id=d.id order by n.created_at desc, n.id desc limit 1) "lastNote"
      from dispute_cases d join tickets t on t.id=d.ticket_id left join stores s on s.id=t.store_id left join customers c on c.id=t.customer_id
      left join users u on u.id=d.updated_by where ${where.join(' and ')}
      order by (d.status = any('{${FINAL.join(',')}}')), d.due_date nulls last, d.updated_at desc limit 500`, vals);
    res.json({ disputes: rows });
  });
  return r;
}
