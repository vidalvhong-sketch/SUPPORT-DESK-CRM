import express from 'express';
import { requireRole } from '../auth/middleware.js';

const view = (f) => ({ id: f.id, name: f.name, color: f.color, hideFromInbox: f.hide_from_inbox });
const COLOR = /^#[0-9a-f]{6}$/i;

// Folders: everyone signed in can see them; only admins add, rename, recolour or delete.
export function folderRoutes({ pool }) {
  const r = express.Router();
  r.get('/folders', async (req, res) => {
    const { rows } = await pool.query('select * from folders where client_id=$1 order by position, id', [req.user.client_id]);
    res.json({ folders: rows.map(view) });
  });
  const read = (b, partial) => {
    const out = {};
    if (!partial || b.name !== undefined) {
      const name = String(b.name ?? '').trim().slice(0, 40);
      if (!name) return { error: 'name' };
      out.name = name;
    }
    if (!partial || b.color !== undefined) {
      if (!COLOR.test(String(b.color ?? ''))) return { error: 'color' };
      out.color = String(b.color).toUpperCase();
    }
    if (b.hideFromInbox !== undefined) out.hide_from_inbox = b.hideFromInbox === true || b.hideFromInbox === 'true';
    return { out };
  };
  r.post('/folders', requireRole('admin'), async (req, res) => {
    const { out, error } = read(req.body || {}, false);
    if (error) return res.status(400).json({ error: 'invalid', field: error });
    try {
      const { rows } = await pool.query(`insert into folders (client_id, name, color, hide_from_inbox, position)
        values ($1,$2,$3,$4,(select coalesce(max(position),0)+1 from folders where client_id=$1)) returning *`, [req.user.client_id, out.name, out.color, !!out.hide_from_inbox]);
      res.status(201).json(view(rows[0]));
    } catch (e) { if (e.code === '23505') return res.status(409).json({ error: 'exists' }); throw e; }
  });
  r.patch('/folders/:id', requireRole('admin'), async (req, res) => {
    const { out, error } = read(req.body || {}, true);
    if (error) return res.status(400).json({ error: 'invalid', field: error });
    const keys = Object.keys(out);
    if (!keys.length) return res.status(400).json({ error: 'invalid' });
    try {
      const { rows } = await pool.query(`update folders set ${keys.map((k, i) => `${k}=$${i + 3}`).join(', ')} where id=$1 and client_id=$2 returning *`,
        [Number(req.params.id), req.user.client_id, ...keys.map((k) => out[k])]);
      if (!rows[0]) return res.status(404).json({ error: 'not_found' });
      res.json(view(rows[0]));
    } catch (e) { if (e.code === '23505') return res.status(409).json({ error: 'exists' }); throw e; }
  });
  r.delete('/folders/:id', requireRole('admin'), async (req, res) => {
    const { rowCount } = await pool.query('delete from folders where id=$1 and client_id=$2', [Number(req.params.id), req.user.client_id]);
    res.status(rowCount ? 204 : 404).end();
  });
  return r;
}
