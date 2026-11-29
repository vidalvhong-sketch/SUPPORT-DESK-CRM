import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { buildApp, loginAs } from './helpers.js';
import { parseRaw } from '../src/mail/parse.js';

const ENV = { INBOUND_DOMAIN: 'desk.example.com', INBOUND_SECRET: 'inbound-secret-123' };
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4830000000049454e44ae426082', 'hex');
const PDF = Buffer.from('%PDF-1.4\n%fake receipt\n');
const HTML = Buffer.from('<script>alert(1)</script>');

function mime(id, parts) {
  const b = 'BOUNDARY123';
  const body = parts.map((p) => [
    `--${b}`, `Content-Type: ${p.type}${p.name ? `; name="${p.name}"` : ''}`,
    p.name ? `Content-Disposition: ${p.inline ? 'inline' : 'attachment'}; filename="${p.name}"` : null,
    p.cid ? `Content-ID: <${p.cid}>` : null,
    p.data ? 'Content-Transfer-Encoding: base64' : null, '',
    p.data ? p.data.toString('base64') : p.text, '',
  ].filter((l) => l !== null).join('\r\n')).join('\r\n');
  return `Message-ID: <${id}@mail.example.com>\r\nFrom: Maria Santos <maria@example.com>\r\nTo: support@purenyx.co\r\nSubject: Damaged item\r\nDate: Tue, 01 Dec 2026 10:00:00 +0000\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="${b}"\r\n\r\n${body}\r\n--${b}--\r\n`;
}
const EMAIL = mime('att1', [
  { type: 'text/plain', text: 'The bottle arrived broken, photo attached.' },
  { type: 'image/png', name: 'broken.png', data: PNG },
  { type: 'application/pdf', name: 'receipt.pdf', data: PDF },
  { type: 'text/html', name: 'page.html', data: HTML },
]);

async function setup(over = {}) {
  const ctx = await buildApp({ env: { ...ENV, ...(over.env || {}) }, mail: over.mail });
  const admin = await loginAs(ctx.app, 'admin');
  const s = await admin.post('/api/stores').send({ name: 'Purenyx' });
  const store = (await admin.get('/api/stores')).body.stores.find((x) => x.id === s.body.id);
  const inbound = (raw) => request(ctx.app).post('/inbound/email').set('Content-Type', 'message/rfc822')
    .set('X-Inbound-Secret', ENV.INBOUND_SECRET).set('X-Envelope-To', store.forwardAddress).send(raw);
  return { ...ctx, admin, store, inbound };
}

test('parseRaw returns attachments with name, type, size and content', async () => {
  const p = await parseRaw(Buffer.from(EMAIL));
  const png = p.attachments.find((a) => a.filename === 'broken.png');
  assert.equal(png.contentType, 'image/png');
  assert.equal(png.size, PNG.length);
  assert.ok(Buffer.isBuffer(png.content));
  assert.equal(png.inline, false);
  assert.equal(p.attachments.length, 3);
});

test('incoming attachments are listed on the ticket without their bytes', async () => {
  const { admin, inbound, close } = await setup();
  const { ticketId } = (await inbound(EMAIL)).body;
  const t = (await admin.get(`/api/tickets/${ticketId}`)).body;
  const atts = t.messages[0].attachments;
  assert.deepEqual(atts.map((a) => a.filename).sort(), ['broken.png', 'page.html', 'receipt.pdf']);
  const png = atts.find((a) => a.filename === 'broken.png');
  assert.deepEqual(Object.keys(png).sort(), ['contentType', 'filename', 'id', 'inline', 'size', 'tooLarge']);
  assert.equal(png.size, PNG.length);
  await close();
});

test('attachments download for signed-in users only; only safe images open in the browser', async () => {
  const { app, admin, inbound, close } = await setup();
  const { ticketId } = (await inbound(EMAIL)).body;
  const atts = (await admin.get(`/api/tickets/${ticketId}`)).body.messages[0].attachments;
  const byName = (n) => atts.find((a) => a.filename === n).id;

  assert.equal((await request(app).get(`/api/attachments/${byName('broken.png')}`)).status, 401);

  const png = await admin.get(`/api/attachments/${byName('broken.png')}`).buffer(true).parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
  assert.equal(png.status, 200);
  assert.equal(png.headers['content-type'], 'image/png');
  assert.match(png.headers['content-disposition'], /^inline/);
  assert.ok(png.body.equals(PNG));

  const pdf = await admin.get(`/api/attachments/${byName('receipt.pdf')}`);
  assert.match(pdf.headers['content-disposition'], /^attachment; filename="receipt.pdf"/);

  const html = await admin.get(`/api/attachments/${byName('page.html')}`);
  assert.equal(html.headers['content-type'], 'application/octet-stream');
  assert.match(html.headers['content-disposition'], /^attachment/);
  assert.equal(html.headers['x-content-type-options'], 'nosniff');

  assert.equal((await admin.get('/api/attachments/999999')).status, 404);
  await close();
});

test('a resent email does not duplicate its attachments', async () => {
  const { pool, inbound, close } = await setup();
  await inbound(EMAIL);
  await inbound(EMAIL);
  assert.equal((await pool.query('select count(*)::int n from attachments')).rows[0].n, 3);
  await close();
});

test('an attachment over the size limit is listed but its file is not stored', async () => {
  const { admin, pool, inbound, close } = await setup();
  const big = Buffer.alloc(16 * 1024 * 1024, 1);
  const { ticketId } = (await inbound(mime('big1', [{ type: 'text/plain', text: 'video attached' }, { type: 'video/mp4', name: 'unboxing.mp4', data: big }]))).body;
  const a = (await admin.get(`/api/tickets/${ticketId}`)).body.messages[0].attachments[0];
  assert.equal(a.filename, 'unboxing.mp4');
  assert.equal((await pool.query('select data is null as gone, too_large from attachments where id=$1', [a.id])).rows[0].gone, true);
  assert.equal((await admin.get(`/api/attachments/${a.id}`)).status, 410);
  await close();
});

test('agents can attach files to a reply; they are sent and kept on the ticket', async () => {
  const sent = [];
  const mail = { testSmtp: async () => {}, smtpSend: async (inbox, raw) => { sent.push(String(raw)); } };
  const { admin, inbound, store, close } = await setup({ mail, env: { SEND_MODE: 'live' } });
  await admin.post('/api/inboxes/forward').send({ storeId: store.id, address: 'support@purenyx.co', smtpHost: 'smtp.gmail.com', smtpPort: 465, username: 'support@purenyx.co', password: 'x' });
  const { ticketId } = (await inbound(EMAIL)).body;

  const res = await admin.post(`/api/tickets/${ticketId}/reply`).field('body', 'Here is your return label.').field('close', 'false')
    .attach('files', PDF, { filename: 'return-label.pdf', contentType: 'application/pdf' });
  assert.equal(res.status, 200);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /filename="?return-label\.pdf"?/);
  assert.match(sent[0], /Here is your return label\./);
  const msgs = (await admin.get(`/api/tickets/${ticketId}`)).body.messages;
  assert.deepEqual(msgs.find((m) => m.direction === 'out').attachments.map((a) => a.filename), ['return-label.pdf']);
  await close();
});

test('reply attachments are limited to 5 files of 10 MB each', async () => {
  const mail = { testSmtp: async () => {}, smtpSend: async () => {} };
  const { admin, inbound, store, close } = await setup({ mail, env: { SEND_MODE: 'live' } });
  await admin.post('/api/inboxes/forward').send({ storeId: store.id, address: 'support@purenyx.co', smtpHost: 'smtp.gmail.com', smtpPort: 465, username: 'support@purenyx.co', password: 'x' });
  const { ticketId } = (await inbound(EMAIL)).body;
  let six = admin.post(`/api/tickets/${ticketId}/reply`).field('body', 'hi');
  for (let i = 0; i < 6; i++) six = six.attach('files', PDF, { filename: `f${i}.pdf`, contentType: 'application/pdf' });
  const r6 = await six;
  assert.equal(r6.status, 400);
  assert.equal(r6.body.error, 'too_many_files');
  const big = await admin.post(`/api/tickets/${ticketId}/reply`).field('body', 'hi')
    .attach('files', Buffer.alloc(11 * 1024 * 1024), { filename: 'big.pdf', contentType: 'application/pdf' });
  assert.equal(big.status, 400);
  assert.equal(big.body.error, 'file_too_large');
  await close();
});
