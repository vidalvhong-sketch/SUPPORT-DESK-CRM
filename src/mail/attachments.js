import express from 'express';
import contentDisposition from 'content-disposition';

export const MAX_STORED_ATTACHMENT = 15 * 1024 * 1024; // larger incoming files are listed but not kept
export const MAX_ATTACHMENTS_PER_MESSAGE = 20;
const INLINE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const KEEP_TYPES = [...INLINE_TYPES, 'application/pdf', 'text/plain', 'text/csv', 'application/zip',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'video/mp4', 'video/quicktime', 'audio/mpeg', 'image/heic'];

export async function saveAttachments(db, { clientId, messageId, attachments = [] }) {
  for (const a of attachments.slice(0, MAX_ATTACHMENTS_PER_MESSAGE)) {
    const content = Buffer.isBuffer(a.content) ? a.content : Buffer.from(a.content || '');
    const size = Number(a.size ?? content.length) || content.length;
    const tooLarge = size > MAX_STORED_ATTACHMENT;
    await db.query(`insert into attachments (client_id, message_id, filename, content_type, size, inline, content_id, data, too_large)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [clientId, messageId, String(a.filename || 'file').replace(/\u0000/g, '').slice(0, 200), String(a.contentType || 'application/octet-stream').toLowerCase().slice(0, 100),
        size, !!a.inline, a.contentId || null, tooLarge ? null : content, tooLarge]);
  }
}

export async function attachmentsFor(pool, messageIds) {
  if (!messageIds.length) return new Map();
  const { rows } = await pool.query(`select id, message_id, filename, content_type, size, inline, too_large from attachments
    where message_id = any($1::int[]) order by id`, [messageIds]);
  const by = new Map();
  for (const r of rows) {
    if (!by.has(r.message_id)) by.set(r.message_id, []);
    by.get(r.message_id).push({ id: r.id, filename: r.filename, contentType: r.content_type, size: r.size, inline: r.inline, tooLarge: r.too_large });
  }
  return by;
}

export function attachmentRoutes({ pool }) {
  const r = express.Router();
  r.get('/attachments/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(404).json({ error: 'not_found' });
    const { rows } = await pool.query(`select a.filename, a.content_type, a.data, a.too_large from attachments a
      join messages m on m.id=a.message_id where a.id=$1 and m.client_id=$2`, [id, req.user.client_id]);
    const a = rows[0];
    if (!a) return res.status(404).json({ error: 'not_found' });
    if (!a.data) return res.status(410).json({ error: 'too_large' });
    const inline = INLINE_TYPES.includes(a.content_type);
    res.set({
      'Content-Type': KEEP_TYPES.includes(a.content_type) ? a.content_type : 'application/octet-stream',
      'Content-Disposition': contentDisposition(a.filename, { type: inline ? 'inline' : 'attachment' }),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, max-age=3600',
    });
    res.send(a.data);
  });
  return r;
}
