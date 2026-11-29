import { saveAttachments } from './attachments.js';
import { convert } from 'html-to-text';

export const MAX_BODY = 100000;
const MARK = '\n[message truncated]';

export function bodyText({ text, html }) {
  let body = text && text.trim() ? text : html ? convert(html, {
    wordwrap: false,
    selectors: [{ selector: 'script', format: 'skip' }, { selector: 'style', format: 'skip' }, { selector: 'img', format: 'skip' }, { selector: 'a', options: { ignoreHref: true } }],
  }) : '';
  body = body.replace(/\r\n/g, '\n').trim();
  return body.length > MAX_BODY ? body.slice(0, MAX_BODY) + MARK : body;
}

async function findTicket(client, m) {
  if (m.providerThreadId) {
    const { rows } = await client.query('select id from tickets where client_id=$1 and store_id=$2 and provider_thread_id=$3 order by id limit 1', [m.clientId, m.storeId, m.providerThreadId]);
    if (rows[0]) return rows[0].id;
  }
  const ids = [m.inReplyTo, ...(m.references || [])].filter(Boolean);
  if (ids.length) {
    const { rows } = await client.query(`select t.id from messages msg join tickets t on t.id=msg.ticket_id
      where msg.client_id=$1 and t.store_id=$2 and msg.rfc_message_id = any($3) order by msg.id desc limit 1`, [m.clientId, m.storeId, ids]);
    if (rows[0]) return rows[0].id;
  }
  return null;
}

const noNul = (v) => (typeof v === 'string' ? v.replace(/\u0000/g, '') : v);

export async function ingestMessage(pool, raw) {
  const m = { ...raw, subject: noNul(raw.subject), text: noNul(raw.text), html: noNul(raw.html), to: noNul(raw.to),
    from: { email: noNul(raw.from.email || ''), name: noNul(raw.from.name || '') } };
  if (!m.from.email) throw new Error('message has no sender address');
  const rfcId = m.rfcMessageId || (m.providerMessageId ? `<provider-${m.providerMessageId}@local>` : null);
  if (!rfcId) throw new Error('message has no id');
  const client = await pool.connect();
  try {
    await client.query('begin');
    const dup = await client.query(`select 1 from messages msg join tickets t on t.id=msg.ticket_id
      where msg.client_id=$1 and (msg.rfc_message_id=$2 or (msg.provider_message_id is not null and msg.provider_message_id=$3 and t.store_id=$4))`,
      [m.clientId, rfcId, m.providerMessageId || null, m.storeId]);
    if (dup.rowCount) { await client.query('rollback'); return { ticketId: null, created: false, duplicate: true }; }

    let ticketId = await findTicket(client, m);
    let created = false;
    if (!ticketId) {
      if (m.direction !== 'in') { await client.query('rollback'); return { ticketId: null, created: false, duplicate: false }; }
      const cust = await client.query(`insert into customers (client_id, email, name) values ($1,$2,$3)
        on conflict (client_id, lower(email)) do update set name = case when customers.name='' then excluded.name else customers.name end returning id`,
        [m.clientId, m.from.email.toLowerCase(), m.from.name || '']);
      const t = await client.query(`insert into tickets (client_id, store_id, customer_id, channel, subject, provider_thread_id, last_message_at)
        values ($1,$2,$3,'email',$4,$5,$6) returning id`, [m.clientId, m.storeId, cust.rows[0].id, (m.subject || '(no subject)').slice(0, 500), m.providerThreadId || null, m.date]);
      ticketId = t.rows[0].id; created = true;
    }
    const ins = await client.query(`insert into messages (client_id, ticket_id, direction, from_addr, to_addr, body_text, rfc_message_id, in_reply_to, provider_message_id, created_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict (client_id, rfc_message_id) do nothing returning id`,
      [m.clientId, ticketId, m.direction, m.from.email, m.to || '', bodyText(m), rfcId, m.inReplyTo || null, m.providerMessageId || null, m.date]);
    if (!ins.rowCount) { await client.query('rollback'); return { ticketId: null, created: false, duplicate: true }; }
    await saveAttachments(client, { clientId: m.clientId, messageId: ins.rows[0].id, attachments: raw.attachments });
    if (m.direction === 'in') {
      await client.query(`update tickets set status='open', last_message_at=greatest(last_message_at,$2), updated_at=now(),
        provider_thread_id=coalesce(provider_thread_id,$3) where id=$1`, [ticketId, m.date, m.providerThreadId || null]);
    } else {
      await client.query('update tickets set last_message_at=greatest(last_message_at,$2), updated_at=now() where id=$1', [ticketId, m.date]);
    }
    await client.query('commit');
    return { ticketId, created, duplicate: false };
  } catch (e) { await client.query('rollback'); throw e; } finally { client.release(); }
}
