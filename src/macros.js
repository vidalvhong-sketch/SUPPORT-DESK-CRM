import express from 'express';
import { requireRole } from './auth/middleware.js';

export function renderMacro(body, { customerName, agentName } = {}) {
  const first = String(customerName || '').trim().split(/\s+/)[0] || 'there';
  return String(body)
    .replace(/\{\{\s*first_name\s*\}\}/g, first)
    .replace(/\{\{\s*agent\s*\}\}/g, String(agentName || '').trim() || 'Support Team');
}

export function macroRoutes({ pool }) {
  const r = express.Router();
  const admin = requireRole('admin');
  const view = (m) => ({ id: m.id, name: m.name, body: m.body, storeId: m.store_id });

  r.get('/macros', async (req, res) => {
    const storeId = req.query.storeId ? Number(req.query.storeId) : null;
    const { rows } = storeId
      ? await pool.query('select * from macros where client_id=$1 and (store_id is null or store_id=$2) order by name', [req.user.client_id, storeId])
      : await pool.query('select * from macros where client_id=$1 order by name', [req.user.client_id]);
    res.json({ macros: rows.map(view) });
  });
  function valid(b) {
    if (!b.name || !String(b.name).trim()) return 'name';
    if (!b.body || !String(b.body).trim()) return 'body';
    return null;
  }
  r.post('/macros', admin, async (req, res) => {
    const b = req.body || {};
    const bad = valid(b);
    if (bad) return res.status(400).json({ error: 'invalid', field: bad });
    const { rows } = await pool.query('insert into macros (client_id, store_id, name, body) values ($1,$2,$3,$4) returning id', [req.user.client_id, b.storeId || null, String(b.name).trim(), String(b.body)]);
    res.status(201).json({ id: rows[0].id });
  });
  r.patch('/macros/:id', admin, async (req, res) => {
    const b = req.body || {};
    const bad = valid(b);
    if (bad) return res.status(400).json({ error: 'invalid', field: bad });
    await pool.query('update macros set name=$3, body=$4, store_id=$5 where id=$1 and client_id=$2', [req.params.id, req.user.client_id, String(b.name).trim(), String(b.body), b.storeId || null]);
    res.json({ ok: true });
  });
  r.delete('/macros/:id', admin, async (req, res) => {
    await pool.query('delete from macros where id=$1 and client_id=$2', [req.params.id, req.user.client_id]);
    res.status(204).end();
  });
  r.post('/macros/:id/render', async (req, res) => {
    const m = (await pool.query('select body from macros where id=$1 and client_id=$2', [req.params.id, req.user.client_id])).rows[0];
    if (!m) return res.status(404).json({ error: 'not_found' });
    const c = (await pool.query('select c.name from tickets t join customers c on c.id=t.customer_id where t.id=$1 and t.client_id=$2', [req.body?.ticketId, req.user.client_id])).rows[0];
    res.json({ text: renderMacro(m.body, { customerName: c?.name, agentName: req.user.name }) });
  });
  return r;
}
