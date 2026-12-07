import express from 'express';

export const PRESENCE_TTL_SECONDS = 30;

// Teammates (not `userId`) active on each ticket in the last 30 seconds.
export async function viewersFor(pool, ticketIds, userId) {
  const by = new Map(ticketIds.map((id) => [id, []]));
  if (!ticketIds.length) return by;
  const { rows } = await pool.query(`select p.ticket_id, u.name, u.email, p.typing from ticket_presence p join users u on u.id=p.user_id
    where p.ticket_id = any($1::int[]) and p.user_id <> $2 and p.seen_at > now() - make_interval(secs => $3) order by p.seen_at`,
  [ticketIds, userId, PRESENCE_TTL_SECONDS]);
  for (const r of rows) by.get(r.ticket_id)?.push({ name: r.name || r.email, typing: r.typing });
  return by;
}

export function presenceRoutes({ pool }) {
  const r = express.Router();
  const owned = async (req) => (await pool.query('select 1 from tickets where id=$1 and client_id=$2', [Number(req.params.id), req.user.client_id])).rowCount > 0;
  const others = async (req) => (await viewersFor(pool, [Number(req.params.id)], req.user.id)).get(Number(req.params.id));

  r.get('/tickets/:id/presence', async (req, res) => {
    if (!(await owned(req))) return res.status(404).json({ error: 'not_found' });
    res.json({ others: await others(req) });
  });
  r.post('/tickets/:id/presence', async (req, res) => {
    if (!(await owned(req))) return res.status(404).json({ error: 'not_found' });
    await pool.query(`insert into ticket_presence (client_id, ticket_id, user_id, typing, seen_at) values ($4,$1,$2,$3,now())
      on conflict (ticket_id, user_id) do update set typing=excluded.typing, seen_at=now()`, [Number(req.params.id), req.user.id, req.body?.typing === true, req.user.client_id]);
    res.json({ others: await others(req) });
  });
  r.delete('/tickets/:id/presence', async (req, res) => {
    await pool.query('delete from ticket_presence where ticket_id=$1 and user_id=$2', [Number(req.params.id), req.user.id]);
    res.status(204).end();
  });
  return r;
}

// A teammate's reply sent after the message this agent last saw.
export async function newerTeammateReply(pool, ticketId, seenMessageId, userId) {
  const { rows } = await pool.query(`select m.created_at, coalesce(u.name, u.email, m.from_addr) as by from messages m left join users u on u.id=m.sent_by
    where m.ticket_id=$1 and m.id > $2 and m.direction='out' and m.kind='message' and m.sent_by is distinct from $3 order by m.id desc limit 1`, [ticketId, seenMessageId, userId]);
  return rows[0] || null;
}
