import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';
import { decrypt } from '../lib/crypto.js';

export function realSenders(google, fetchImpl = fetch) {
  return {
    async gmailSend(inbox, raw, { threadId, asDraft }) {
      const token = await google.accessToken(inbox);
      const message = { raw: Buffer.from(raw).toString('base64url'), ...(threadId ? { threadId } : {}) };
      const url = `https://gmail.googleapis.com/gmail/v1/users/me/${asDraft ? 'drafts' : 'messages/send'}`;
      const res = await fetchImpl(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(asDraft ? { message } : message) });
      if (!res.ok) throw new Error(`gmail send ${res.status}`);
      const j = await res.json();
      return { id: asDraft ? j.message?.id : j.id };
    },
    async smtpSend(inbox, raw) {
      const t = nodemailer.createTransport({ host: inbox.smtp_host, port: inbox.smtp_port || 465, secure: (inbox.smtp_port || 465) === 465, auth: { user: inbox.username, pass: decrypt(inbox.password_enc) } });
      await t.sendMail({ envelope: { from: inbox.address, to: extractTo(raw) }, raw });
      return { id: null };
    },
    async imapAppendDraft(inbox, raw) {
      const c = new ImapFlow({ host: inbox.imap_host, port: inbox.imap_port || 993, secure: true, auth: { user: inbox.username, pass: decrypt(inbox.password_enc) }, logger: false });
      await c.connect();
      try {
        const boxes = await c.list();
        const drafts = boxes.find((b) => b.specialUse === '\\Drafts')?.path || 'Drafts';
        await c.append(drafts, raw, ['\\Draft']);
      } finally { await c.logout(); }
      return { id: null };
    },
  };
}

function extractTo(raw) {
  const m = Buffer.from(raw).toString('utf8').match(/^To:\s*(.+)$/im);
  const addr = m && m[1].match(/[^\s<>,]+@[^\s<>,]+/);
  return addr ? addr[0] : undefined;
}
