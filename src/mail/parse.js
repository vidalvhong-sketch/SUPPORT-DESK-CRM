import { simpleParser } from 'mailparser';

export async function parseRaw(raw) {
  const m = await simpleParser(raw, { skipImageLinks: true });
  const from = m.from?.value?.[0] || {};
  const refs = Array.isArray(m.references) ? m.references : (m.references ? [m.references] : []);
  return {
    rfcMessageId: m.messageId || null,
    inReplyTo: m.inReplyTo || null,
    references: refs,
    from: { email: (from.address || '').trim(), name: from.name || '' },
    to: m.to?.text || '',
    subject: m.subject || '',
    text: m.text || undefined,
    html: m.html || undefined,
    date: m.date || new Date(),
    attachments: (m.attachments || []).map((a) => ({
      filename: a.filename || `attachment.${String(a.contentType || 'bin').split('/')[1] || 'bin'}`,
      contentType: String(a.contentType || 'application/octet-stream').toLowerCase(),
      size: a.size ?? a.content?.length ?? 0,
      content: a.content,
      inline: a.contentDisposition === 'inline',
      contentId: a.cid || null,
    })),
  };
}
