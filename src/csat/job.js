import crypto from 'node:crypto';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';

const LABELS = ['', 'Very poor', 'Poor', 'Okay', 'Good', 'Excellent'];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Sends one satisfaction survey per closed email ticket, after the delay set in Settings. Live mode only.
export async function sendDueSurveys({ pool, mail, env }) {
  if (env.SEND_MODE !== 'live') return 0;
  const base = String(env.PUBLIC_URL || '').replace(/\/$/, '');
  if (!base) return 0;
  let count = 0;
  const brands = (await pool.query('select client_id, company_name, csat_delay_minutes, csat_enabled_at from branding where csat_enabled')).rows;
  for (const b of brands) {
    const due = (await pool.query(`select t.id, t.subject, t.assignee_id, t.provider_thread_id, c.email, c.name, i.id inbox_id
        from tickets t join customers c on c.id=t.customer_id join inboxes i on i.store_id=t.store_id
        where t.client_id=$1 and t.status='closed' and t.channel='email'
          and t.closed_at <= now() - make_interval(mins => $2) and t.closed_at > now() - interval '3 days'
          and ($3::timestamptz is null or t.closed_at >= $3) and c.email not like '%@phone.local'
          and not exists (select 1 from csat_surveys s where s.ticket_id=t.id)
        order by t.closed_at limit 50`, [b.client_id, b.csat_delay_minutes, b.csat_enabled_at])).rows;
    for (const t of due) {
      const lastOut = (await pool.query("select sent_by from messages where ticket_id=$1 and direction='out' and kind='message' and sent_by is not null order by created_at desc, id desc limit 1", [t.id])).rows[0];
      const token = crypto.randomBytes(24).toString('base64url');
      const ins = await pool.query(`insert into csat_surveys (client_id, ticket_id, token, agent_id, customer_email) values ($1,$2,$3,$4,$5)
        on conflict (ticket_id) do nothing returning id`, [b.client_id, t.id, token, t.assignee_id || lastOut?.sent_by || null, t.email]);
      if (!ins.rowCount) continue;
      try {
        const inbox = (await pool.query('select * from inboxes where id=$1', [t.inbox_id])).rows[0];
        const lastIn = (await pool.query("select rfc_message_id from messages where ticket_id=$1 and direction='in' and rfc_message_id is not null order by created_at desc, id desc limit 1", [t.id])).rows[0];
        const link = (r) => `${base}/csat/${token}?r=${r}`;
        const first = String(t.name || '').trim().split(/\s+/)[0] || 'there';
        const text = `Hi ${first},\n\nHow did we do? Please rate the help you got from ${b.company_name}:\n\n${[5, 4, 3, 2, 1].map((r) => `${r} - ${LABELS[r]}: ${link(r)}`).join('\n')}\n\nThank you!\n${b.company_name}`;
        const html = `<p>Hi ${esc(first)},</p><p>How did we do? Please rate the help you got from ${esc(b.company_name)}:</p><p>${[5, 4, 3, 2, 1].map((r) => `<a href="${esc(link(r))}" style="display:inline-block;margin:4px;padding:8px 12px;border:1px solid #ccc;border-radius:6px;text-decoration:none">${r} · ${LABELS[r]}</a>`).join('')}</p><p>Thank you!<br>${esc(b.company_name)}</p>`;
        const domain = (inbox.address.split('@')[1] || 'local').toLowerCase();
        const raw = await new MailComposer({
          from: inbox.address, to: t.email, subject: `How did we do? (${t.subject || 'your request'})`, text, html,
          messageId: `<csat-${crypto.randomUUID()}@${domain}>`, inReplyTo: lastIn?.rfc_message_id, references: lastIn ? [lastIn.rfc_message_id] : undefined,
        }).compile().build();
        if (inbox.provider === 'google') await mail.gmailSend(inbox, raw, { threadId: t.provider_thread_id, asDraft: false });
        else await mail.smtpSend(inbox, raw);
        count++;
      } catch (e) {
        console.error('csat send failed for ticket', t.id, e.message);
        await pool.query('delete from csat_surveys where ticket_id=$1 and rating is null', [t.id]); // try again next round
      }
    }
  }
  return count;
}

export function startCsatJob(deps, intervalMs = 60000) {
  const tick = () => sendDueSurveys(deps).catch((e) => console.error('csat job', e.message));
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
