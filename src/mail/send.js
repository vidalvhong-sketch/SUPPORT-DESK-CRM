import crypto from 'node:crypto';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import { saveAttachments } from './attachments.js';

export class SendError extends Error { constructor(code) { super(code); this.code = code; } }

const reSubject = (s) => (/^\s*re\s*:/i.test(s || '') ? s : `Re: ${s || ''}`.trim());

export async function sendReply({ pool, mail, env }, { ticketId, userId, body, close = false, clientId = 1, attachments = [], newThread = false }) {
  const text = String(body || '').trim();
  if (!text) throw new SendError('empty');
  const { rows } = await pool.query(`select t.*, c.email customer_email, c.name customer_name, s.signature, i.id inbox_id
      from tickets t join customers c on c.id=t.customer_id left join stores s on s.id=t.store_id left join inboxes i on i.store_id=t.store_id
      where t.id=$1 and t.client_id=$2`, [ticketId, clientId]);
  const t = rows[0];
  if (!t) throw new SendError('not_found');
  if (!t.inbox_id) throw new SendError('no_inbox');
  const inbox = (await pool.query('select * from inboxes where id=$1', [t.inbox_id])).rows[0];
  const lastIn = (await pool.query("select rfc_message_id from messages where ticket_id=$1 and direction='in' order by created_at desc, id desc limit 1", [ticketId])).rows[0];
  const refs = (await pool.query('select rfc_message_id from messages where ticket_id=$1 and rfc_message_id is not null order by created_at, id', [ticketId])).rows.map((r) => r.rfc_message_id);

  const fullText = t.signature ? `${text}\n\n${t.signature}` : text;
  const domain = (inbox.address.split('@')[1] || 'local').toLowerCase();
  const messageId = `<sd-${crypto.randomUUID()}@${domain}>`;
  const raw = await new MailComposer({
    from: inbox.address, to: t.customer_email, subject: newThread ? t.subject : reSubject(t.subject), text: fullText,
    messageId, inReplyTo: lastIn?.rfc_message_id, references: refs,
    attachments: attachments.map((a) => ({ filename: a.filename, contentType: a.contentType, content: a.content })),
  }).compile().build();

  const live = env.SEND_MODE === 'live';
  let providerId = null;
  if (inbox.provider === 'google') {
    providerId = (await mail.gmailSend(inbox, raw, { threadId: t.provider_thread_id, asDraft: !live }))?.id || null;
  } else if (live) {
    await mail.smtpSend(inbox, raw);
  } else if (inbox.provider === 'forward') {
    // Test mode for a forwarding store: the draft stays in the desk only (there is no mailbox to save it to).
  } else {
    await mail.imapAppendDraft(inbox, raw);
  }
  const mode = live ? 'sent' : 'draft';
  const ins = await pool.query(`insert into messages (client_id, ticket_id, direction, from_addr, to_addr, body_text, rfc_message_id, in_reply_to, provider_message_id, sent_by, mode)
    values ($1,$2,'out',$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
    [clientId, ticketId, inbox.address, t.customer_email, fullText, messageId, lastIn?.rfc_message_id || null, providerId, userId, mode]);
  await saveAttachments(pool, { clientId, messageId: ins.rows[0].id, attachments });
  await pool.query('update tickets set status=$2, last_message_at=now(), updated_at=now() where id=$1', [ticketId, close ? 'closed' : 'pending']);
  return { messageId: ins.rows[0].id, mode };
}

const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/;

// Forwards the whole conversation to another address (warehouse, supplier, a teammate's inbox), sent from the store's mailbox.
// Recorded on the ticket as a forward; it does not change the ticket's status.
export async function sendForward({ pool, mail, env }, { ticketId, userId, to, body, clientId = 1 }) {
  const target = String(to || '').trim().toLowerCase();
  if (!EMAIL_RE.test(target)) throw new SendError('bad_to');
  const { rows } = await pool.query(`select t.*, c.email customer_email, c.name customer_name, s.signature, i.id inbox_id
      from tickets t join customers c on c.id=t.customer_id left join stores s on s.id=t.store_id left join inboxes i on i.store_id=t.store_id
      where t.id=$1 and t.client_id=$2`, [ticketId, clientId]);
  const t = rows[0];
  if (!t) throw new SendError('not_found');
  if (!t.inbox_id) throw new SendError('no_inbox');
  const inbox = (await pool.query('select * from inboxes where id=$1', [t.inbox_id])).rows[0];
  const thread = (await pool.query(`select m.direction, m.from_addr, m.body_text, m.created_at, u.name agent from messages m left join users u on u.id=m.sent_by
      where m.ticket_id=$1 and m.kind='message' order by m.created_at, m.id`, [ticketId])).rows;
  const customer = t.customer_name ? `${t.customer_name} <${t.customer_email}>` : t.customer_email;
  const quoted = thread.map((m) => `From: ${m.direction === 'in' ? customer : (m.agent || inbox.address)}\nDate: ${new Date(m.created_at).toUTCString()}\n\n${m.body_text}`).join('\n\n---\n\n');
  const note = String(body || '').trim();
  const fullText = `${note ? note + '\n\n' : ''}---------- Forwarded conversation ----------\nSubject: ${t.subject || ''}\nCustomer: ${customer}\n\n${quoted}`;
  const domain = (inbox.address.split('@')[1] || 'local').toLowerCase();
  const raw = await new MailComposer({ from: inbox.address, to: target, subject: `Fwd: ${t.subject || ''}`.trim(), text: fullText, messageId: `<sd-${crypto.randomUUID()}@${domain}>` }).compile().build();
  const live = env.SEND_MODE === 'live';
  if (inbox.provider === 'google') await mail.gmailSend(inbox, raw, { asDraft: !live });
  else if (live) await mail.smtpSend(inbox, raw);
  else if (inbox.provider !== 'forward') await mail.imapAppendDraft(inbox, raw);
  const mode = live ? 'sent' : 'draft';
  const ins = await pool.query(`insert into messages (client_id, ticket_id, direction, from_addr, to_addr, body_text, sent_by, mode, kind, channel)
      values ($1,$2,'out',$3,$4,$5,$6,$7,'forward','email') returning id`, [clientId, ticketId, inbox.address, target, note || '(forwarded without a note)', userId, mode]);
  await pool.query('update tickets set updated_at=now() where id=$1', [ticketId]);
  return { messageId: ins.rows[0].id, mode };
}
