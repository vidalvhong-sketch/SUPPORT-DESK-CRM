import express from 'express';
import ExcelJS from 'exceljs';
import { requireRole } from '../auth/middleware.js';
import { notify } from '../events.js';

const DECIDERS = requireRole('admin', 'manager');
const STATUSES = ['requested', 'approved', 'declined', 'refunded'];
const LABEL = { requested: 'Waiting', approved: 'Approved (not refunded yet)', declined: 'Declined', refunded: 'Approved and refunded' };
const REASON = { damaged: 'Damaged item', not_received: 'Not received', wrong_item: 'Wrong item', late_delivery: 'Late delivery', quality: 'Quality issue',
  changed_mind: 'Changed mind / return', subscription: 'Subscription', goodwill: 'Goodwill', other: 'Other' };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const nm = (alias) => `coalesce(nullif(${alias}.name, ''), ${alias}.email)`;

// Refund approvals: agents ask, store managers (and admins) approve or decline with a note, then download the record for the client.
export function approvalRoutes({ pool }) {
  const r = express.Router();

  async function list(req, { forExport = false } = {}) {
    const q = req.query; const vals = [req.user.client_id]; const where = ['f.client_id=$1', "f.status <> 'logged'"];
    const add = (v) => { vals.push(v); return `$${vals.length}`; };
    if (STATUSES.includes(q.status)) where.push(`f.status=${add(q.status)}`);
    if (q.storeId) where.push(`t.store_id=${add(Number(q.storeId))}`);
    const tz = String(q.tz || 'UTC');
    if (DAY.test(q.from || '')) where.push(`f.created_at >= (${add(q.from)}::date)::timestamp at time zone ${add(tz)}`);
    if (DAY.test(q.to || '')) where.push(`f.created_at < (${add(q.to)}::date + 1)::timestamp at time zone ${add(tz)}`);
    const { rows } = await pool.query(`select f.id, f.ticket_id, t.number, s.name store, coalesce(nullif(c.name, ''), c.email) customer, f.amount::text amount, f.currency, f.type,
        f.reason, f.order_name, f.note, f.status, f.created_at, ${nm('u')} requested_by, f.decided_at, ${nm('d')} decided_by, f.decision_note, f.refunded_at, ${nm('p')} refunded_by
      from refunds f join tickets t on t.id=f.ticket_id left join stores s on s.id=t.store_id left join customers c on c.id=t.customer_id
      left join users u on u.id=f.created_by left join users d on d.id=f.decided_by left join users p on p.id=f.refunded_by
      where ${where.join(' and ')} order by ${q.status === 'requested' ? 'f.created_at asc' : 'coalesce(f.decided_at, f.created_at) desc'}, f.id limit ${forExport ? 20000 : 500}`, vals);
    return rows;
  }
  const view = (x) => ({ id: x.id, ticketId: x.ticket_id, ticketNumber: x.number, storeName: x.store, customer: x.customer, amount: x.amount, currency: x.currency,
    type: x.type, reason: x.reason, orderName: x.order_name, note: x.note, status: x.status, requestedAt: x.created_at, requestedBy: x.requested_by,
    decidedAt: x.decided_at, decidedBy: x.decided_by, decisionNote: x.decision_note, refundedAt: x.refunded_at, refundedBy: x.refunded_by });

  r.get('/refund-approvals', DECIDERS, async (req, res) => res.json({ requests: (await list(req)).map(view) }));
  r.get('/refund-approvals/count', DECIDERS, async (req, res) => {
    const { rows } = await pool.query("select count(*)::int n from refunds where client_id=$1 and status='requested'", [req.user.client_id]);
    res.json({ waiting: rows[0].n });
  });

  r.post('/refunds/:id/decision', DECIDERS, async (req, res) => {
    const decision = req.body?.decision;
    if (!['approve', 'decline'].includes(decision)) return res.status(400).json({ error: 'invalid', field: 'decision' });
    const note = String(req.body?.note || '').trim().slice(0, 2000);
    if (decision === 'decline' && !note) return res.status(400).json({ error: 'invalid', field: 'note' });
    const status = decision === 'approve' ? 'approved' : 'declined';
    const { rows } = await pool.query(`update refunds set status=$3, decided_by=$4, decided_at=now(), decision_note=$5
      where id=$1 and client_id=$2 and status='requested' returning ticket_id, amount::text amount, currency, reason, created_by`,
    [Number(req.params.id), req.user.client_id, status, req.user.id, note || null]);
    if (!rows[0]) return res.status(409).json({ error: 'not_waiting' });
    const f = rows[0];
    const head = `${decision === 'approve' ? '✅ Refund approved' : '❌ Refund declined'}: ${f.amount} ${f.currency} (${REASON[f.reason] || 'Other'}).`;
    const next = decision === 'approve' ? ' Refund it in Shopify, then click "Mark as refunded".' : '';
    await pool.query('insert into notes (client_id, ticket_id, author_id, body) values ($1,$2,$3,$4)', [req.user.client_id, f.ticket_id, req.user.id, `${head}${next}${note ? `\nManager note: ${note}` : ''}`]);
    await notify(pool, req.user.client_id, { kind: 'refund_decision', refundId: Number(req.params.id), ticketId: f.ticket_id, decision: status, userId: f.created_by });
    res.json({ ok: true, status });
  });

  r.get('/refund-approvals.xlsx', DECIDERS, async (req, res) => {
    const rows = await list(req, { forExport: true });
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Support Desk';
    const sum = wb.addWorksheet('Summary');
    const from = req.query.from || 'start'; const to = req.query.to || 'today';
    sum.addRow(['Refund approvals report']).font = { bold: true, size: 14 };
    sum.addRow([`Dates: ${from} to ${to}`]);
    sum.addRow([]);
    sum.addRow(['Status', 'Requests', 'Amount by currency']).font = { bold: true };
    for (const st of STATUSES) {
      const of = rows.filter((x) => x.status === st);
      const money = Object.entries(of.reduce((m, x) => ({ ...m, [x.currency]: (m[x.currency] || 0) + Number(x.amount) }), {})).map(([c, n]) => `${n.toFixed(2)} ${c}`).join(', ');
      sum.addRow([LABEL[st], of.length, money || '0.00']);
    }
    sum.columns.forEach((c, i) => { c.width = [32, 12, 30][i]; });
    const ws = wb.addWorksheet('Requests');
    ws.columns = [['Ticket #', 10], ['Store', 16], ['Customer', 22], ['Amount', 11], ['Currency', 9], ['Type', 13], ['Reason', 20], ['Order', 10], ['Agent note', 34],
      ['Status', 24], ['Requested by', 16], ['Requested at', 18], ['Decided by', 16], ['Decided at', 18], ['Manager note', 40], ['Refunded at', 18]].map(([header, width]) => ({ header, width }));
    ws.getRow(1).font = { bold: true };
    for (const x of rows) {
      ws.addRow([x.number, x.store || '', x.customer || '', Number(x.amount), x.currency, x.type === 'store_credit' ? 'Store credit' : 'Refund', REASON[x.reason] || 'Other',
        x.order_name || '', x.note || '', LABEL[x.status], x.requested_by || '', x.created_at, x.decided_by || '', x.decided_at || '', x.decision_note || '', x.refunded_at || '']);
    }
    ws.getColumn(4).numFmt = '#,##0.00';
    [12, 14, 16].forEach((c) => { ws.getColumn(c).numFmt = 'yyyy-mm-dd hh:mm'; });
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="refund-approvals-${from}-to-${to}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  });
  return r;
}
