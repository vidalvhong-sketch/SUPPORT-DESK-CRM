import { viewersFor } from './presence.js';
import { attachmentsFor } from '../mail/attachments.js';
const VIEWS = {
  open: "t.status='open'",
  pending: "t.status='pending'",
  closed: "t.status='closed'",
  mine: "t.assignee_id=$UID and t.status<>'closed'",
  unassigned: "t.assignee_id is null and t.status<>'closed'",
  all: 'true',
};
export const STATUSES = ['open', 'pending', 'closed'];
export const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
export const CHANNELS = ['email', 'call', 'chat', 'sms'];

const likeEscape = (s) => s.replace(/[\\%_]/g, (c) => '\\' + c);

export function buildFilter(user, q) {
  const vals = [user.client_id];
  const where = ['t.client_id=$1'];
  const add = (v) => { vals.push(v); return `$${vals.length}`; };
  if (q.folder) {
    // A folder shows every ticket in it, whatever its status.
    where.push(`t.folder_id=${add(Number(q.folder) || 0)}`);
  } else {
    const view = VIEWS[q.view] ? q.view : 'open';
    where.push(VIEWS[view].includes('$UID') ? VIEWS[view].replace('$UID', add(user.id)) : VIEWS[view]);
    where.push('not exists (select 1 from folders f where f.id=t.folder_id and f.hide_from_inbox)'); // Spam stays out of the inbox views
  }
  if (q.storeId) where.push(`t.store_id=${add(Number(q.storeId))}`);
  if (q.channel && CHANNELS.includes(q.channel)) where.push(`t.channel=${add(q.channel)}`);
  if (q.priority && PRIORITIES.includes(q.priority)) where.push(`t.priority=${add(q.priority)}`);
  if (q.tag) where.push(`${add(String(q.tag))} = any(t.tags)`);
  if (q.q && String(q.q).trim()) {
    const raw = String(q.q).trim();
    const p = add('%' + likeEscape(raw) + '%');
    const num = /^#?\d{1,9}$/.test(raw) ? `t.number=${add(Number(raw.replace('#', '')))} or ` : '';
    where.push(`(${num}t.subject ilike ${p} or c.email ilike ${p} or c.name ilike ${p} or exists (select 1 from messages m where m.ticket_id=t.id and m.body_text ilike ${p}))`);
  }
  return { where: where.join(' and '), vals };
}

const LIST_SELECT = `select t.id, t.number, t.store_id, s.name store_name, t.channel, t.subject, t.status, t.priority, t.tags, t.last_message_at,
  fo.id folder_id, fo.name folder_name, fo.color folder_color,
  c.name customer_name, c.email customer_email, u.id assignee_id, u.name assignee_name,
  (select left(m.body_text, 160) from messages m where m.ticket_id=t.id order by m.created_at desc, m.id desc limit 1) snippet
  from tickets t left join customers c on c.id=t.customer_id left join stores s on s.id=t.store_id left join users u on u.id=t.assignee_id left join folders fo on fo.id=t.folder_id`;

const listView = (r) => ({
  id: r.id, number: r.number, storeId: r.store_id, storeName: r.store_name, channel: r.channel,
  customer: { name: r.customer_name || '', email: r.customer_email || '' }, subject: r.subject, snippet: r.snippet || '',
  status: r.status, priority: r.priority, assignee: r.assignee_id ? { id: r.assignee_id, name: r.assignee_name } : null,
  tags: r.tags, lastMessageAt: r.last_message_at,
  folder: r.folder_id ? { id: r.folder_id, name: r.folder_name, color: r.folder_color } : null,
});

export async function listTickets(pool, user, q, { limit = 50, offset = 0 } = {}) {
  const { where, vals } = buildFilter(user, q);
  const total = (await pool.query(`select count(*)::int n from tickets t left join customers c on c.id=t.customer_id where ${where}`, vals)).rows[0].n;
  const rows = (await pool.query(`${LIST_SELECT} where ${where} order by t.last_message_at desc, t.id desc limit ${Number(limit)} offset ${Number(offset)}`, vals)).rows;
  const viewers = await viewersFor(pool, rows.map((r) => r.id), user.id);
  return { tickets: rows.map((r) => ({ ...listView(r), viewers: viewers.get(r.id) || [] })), total };
}

export async function countViews(pool, user, q) {
  const out = {};
  for (const v of Object.keys(VIEWS)) {
    const { where, vals } = buildFilter(user, { storeId: q.storeId, channel: q.channel, view: v });
    out[v] = (await pool.query(`select count(*)::int n from tickets t where ${where}`, vals)).rows[0].n;
  }
  // Folders count tickets still being worked on (not closed).
  const fv = [user.client_id]; const fw = ['t.client_id=$1', "t.status<>'closed'", 't.folder_id is not null'];
  if (q.storeId) { fv.push(Number(q.storeId)); fw.push(`t.store_id=$${fv.length}`); }
  if (q.channel && CHANNELS.includes(q.channel)) { fv.push(q.channel); fw.push(`t.channel=$${fv.length}`); }
  out.folders = Object.fromEntries((await pool.query(`select t.folder_id, count(*)::int n from tickets t where ${fw.join(' and ')} group by t.folder_id`, fv)).rows.map((r) => [r.folder_id, r.n]));
  return out;
}

export async function getTicket(pool, user, id) {
  const { rows } = await pool.query(`${LIST_SELECT} where t.id=$1 and t.client_id=$2`, [id, user.client_id]);
  if (!rows[0]) return null;
  const messages = (await pool.query(`select m.id, m.direction, m.from_addr, m.to_addr, m.body_text, m.mode, m.channel, m.kind, m.created_at, u.name sent_by_name
    from messages m left join users u on u.id=m.sent_by where m.ticket_id=$1 order by m.created_at, m.id`, [id])).rows;
  const atts = await attachmentsFor(pool, messages.map((m) => m.id));
  const notes = (await pool.query(`select n.id, n.body, n.created_at, u.id uid, u.name uname from notes n left join users u on u.id=n.author_id
    where n.ticket_id=$1 order by n.created_at, n.id`, [id])).rows;
  const chat = (await pool.query('select max(last_seen_at) seen from chat_sessions where ticket_id=$1', [id])).rows[0];
  return {
    ticket: { ...listView(rows[0]), chatLive: !!chat.seen, chatSeenAt: chat.seen },
    messages: messages.map((m) => ({ id: m.id, direction: m.direction, from: m.from_addr, to: m.to_addr, body: m.body_text, mode: m.mode, channel: m.channel, kind: m.kind, sentBy: m.sent_by_name || null, createdAt: m.created_at, attachments: atts.get(m.id) || [] })),
    notes: notes.map((n) => ({ id: n.id, body: n.body, author: { id: n.uid, name: n.uname }, createdAt: n.created_at })),
  };
}

export function normalizeTags(tags) {
  const seen = new Map();
  for (const t of Array.isArray(tags) ? tags : []) {
    const clean = String(t).trim().replace(/^#+/, '').trim().slice(0, 40);
    if (clean && !seen.has(clean.toLowerCase())) seen.set(clean.toLowerCase(), clean);
  }
  return [...seen.values()].slice(0, 20);
}
