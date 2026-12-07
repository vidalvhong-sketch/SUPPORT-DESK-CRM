import express from 'express';
import { requireRole } from '../auth/middleware.js';

export const WORK_STATUSES = ['online', 'break', 'meeting', 'unavailable', 'back_office'];
export const ONLINE_SECONDS = 90; // the page checks in every 30 s
const AWAY_SECONDS = 120; // a longer gap means the desk was closed: start a new period instead of counting the gap

// Ends the open status period (sign-out, or before starting a new one).
export async function endStatus(db, userId, at = null) {
  await db.query('update status_log set ended_at = coalesce($2, now()) where user_id=$1 and ended_at is null', [userId, at]);
}

async function openStatus(db, user, status) {
  await db.query('insert into status_log (client_id, user_id, status) values ($1,$2,$3) on conflict do nothing', [user.client_id, user.id, status]);
}

export function teamRoutes({ pool }) {
  const r = express.Router();

  r.get('/me/status', async (req, res) => {
    const { rows } = await pool.query('select work_status status, work_status_since since from users where id=$1', [req.user.id]);
    res.json(rows[0]);
  });

  r.put('/me/status', async (req, res) => {
    const status = req.body?.status;
    if (!WORK_STATUSES.includes(status)) return res.status(400).json({ error: 'invalid', field: 'status' });
    const client = await pool.connect();
    try {
      await client.query('begin');
      await endStatus(client, req.user.id);
      await openStatus(client, req.user, status);
      const { rows } = await client.query('update users set work_status=$2, work_status_since=now(), last_seen_at=now() where id=$1 returning work_status status, work_status_since since', [req.user.id, status]);
      await client.query('commit');
      res.json(rows[0]);
    } catch (e) { await client.query('rollback'); throw e; } finally { client.release(); }
  });

  // The open desk checks in every 30 s; this is what "online" means.
  r.post('/me/heartbeat', async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query('begin');
      const u = (await client.query(`select work_status, last_seen_at, last_seen_at < now() - make_interval(secs => $2) away from users where id=$1 for update`, [req.user.id, AWAY_SECONDS])).rows[0];
      const open = (await client.query('select id from status_log where user_id=$1 and ended_at is null', [req.user.id])).rows[0];
      if (!open) await openStatus(client, req.user, u.work_status);
      else if (u.last_seen_at === null || u.away) {
        await endStatus(client, req.user.id, u.last_seen_at);
        await openStatus(client, req.user, u.work_status);
      }
      await client.query('update users set last_seen_at=now() where id=$1', [req.user.id]);
      await client.query('commit');
      res.json({ status: u.work_status });
    } catch (e) { await client.query('rollback'); throw e; } finally { client.release(); }
  });

  r.get('/team', requireRole('admin', 'observer', 'manager'), async (req, res) => {
    const { rows } = await pool.query(`select id, coalesce(nullif(name, ''), email) as name, email, role, work_status status, work_status_since since, last_seen_at "lastSeen",
        coalesce(last_seen_at > now() - make_interval(secs => $2), false) online
      from users where client_id=$1 and approved and role in ('admin', 'agent', 'chargeback') order by lower(coalesce(nullif(name, ''), email))`, [req.user.client_id, ONLINE_SECONDS]);
    res.json({ team: rows.map((u) => ({ ...u, shown: u.online ? u.status : 'offline' })) });
  });
  return r;
}
