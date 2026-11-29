import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { ingestMessage } from '../src/mail/ingest.js';

async function setup() {
  const db = await freshDb();
  await db.pool.query("insert into stores (id, name, shop_domain) values (1,'Purenyx','purenyx.myshopify.com'), (2,'Seora','seora.myshopify.com')");
  return db;
}
const base = (over = {}) => ({
  clientId: 1, storeId: 1, direction: 'in', providerThreadId: 'th1', providerMessageId: 'g1',
  rfcMessageId: '<m1@mail.example.com>', from: { email: 'Maria@Example.com', name: 'Maria Santos' }, to: 'support@purenyx.co',
  subject: 'Where is my order?', text: 'Hi, tracking has not moved.', date: new Date('2026-12-01T10:00:00Z'), ...over,
});
const count = async (pool, t) => (await pool.query(`select count(*)::int n from ${t}`)).rows[0].n;

test('new inbound creates ticket and customer', async () => {
  const { pool, close } = await setup();
  const r = await ingestMessage(pool, base());
  assert.equal(r.created, true);
  assert.equal(r.duplicate, false);
  const { rows } = await pool.query('select t.*, c.email, c.name cname from tickets t join customers c on c.id=t.customer_id');
  assert.equal(rows[0].subject, 'Where is my order?');
  assert.equal(rows[0].status, 'open');
  assert.equal(rows[0].channel, 'email');
  assert.equal(rows[0].cname, 'Maria Santos');
  await close();
});

test('same message twice is a duplicate', async () => {
  const { pool, close } = await setup();
  await ingestMessage(pool, base());
  const r = await ingestMessage(pool, base());
  assert.equal(r.duplicate, true);
  assert.equal(await count(pool, 'messages'), 1);
  assert.equal(await count(pool, 'tickets'), 1);
  await close();
});

test('reply by In-Reply-To joins the ticket', async () => {
  const { pool, close } = await setup();
  const first = await ingestMessage(pool, base({ providerThreadId: null }));
  const r = await ingestMessage(pool, base({ providerThreadId: null, rfcMessageId: '<m2@x>', providerMessageId: 'g2', inReplyTo: '<m1@mail.example.com>', text: 'Any update?' }));
  assert.equal(r.ticketId, first.ticketId);
  assert.equal(r.created, false);
  assert.equal(await count(pool, 'tickets'), 1);
  await close();
});

test('thread ids never match across stores', async () => {
  const { pool, close } = await setup();
  const a = await ingestMessage(pool, base());
  const b = await ingestMessage(pool, base({ storeId: 2, rfcMessageId: '<other@x>', providerMessageId: 'g6' }));
  assert.notEqual(a.ticketId, b.ticketId);
  await close();
});

test('customer reply reopens closed ticket', async () => {
  const { pool, close } = await setup();
  const first = await ingestMessage(pool, base());
  await pool.query("update tickets set status='closed' where id=$1", [first.ticketId]);
  const r = await ingestMessage(pool, base({ rfcMessageId: '<m3@x>', providerMessageId: 'g3', text: 'Still broken' }));
  assert.equal(r.ticketId, first.ticketId);
  const { rows } = await pool.query('select status from tickets where id=$1', [first.ticketId]);
  assert.equal(rows[0].status, 'open');
  await close();
});

test('our own outbound copy does not reopen or create', async () => {
  const { pool, close } = await setup();
  const first = await ingestMessage(pool, base());
  await pool.query("update tickets set status='pending' where id=$1", [first.ticketId]);
  const out = await ingestMessage(pool, base({ direction: 'out', rfcMessageId: '<sent1@x>', providerMessageId: 'g4', from: { email: 'support@purenyx.co', name: '' } }));
  assert.equal(out.ticketId, first.ticketId);
  assert.equal((await pool.query('select status from tickets')).rows[0].status, 'pending');
  const lone = await ingestMessage(pool, base({ direction: 'out', providerThreadId: 'nothread', rfcMessageId: '<sent2@x>', providerMessageId: 'g5' }));
  assert.deepEqual(lone, { ticketId: null, created: false, duplicate: false });
  await close();
});

test('html-only email stored as plain text without script content', async () => {
  const { pool, close } = await setup();
  await ingestMessage(pool, base({ text: undefined, html: '<script>alert(1)</script><style>p{}</style><p>Hi <b>there</b></p>' }));
  const { rows } = await pool.query('select body_text from messages');
  assert.equal(rows[0].body_text, 'Hi there');
  await close();
});

test('huge body is capped with marker', async () => {
  const { pool, close } = await setup();
  await ingestMessage(pool, base({ text: 'a'.repeat(150000) }));
  const { rows } = await pool.query('select body_text from messages');
  assert.equal(rows[0].body_text.length, 100000 + '\n[message truncated]'.length);
  assert.ok(rows[0].body_text.endsWith('\n[message truncated]'));
  await close();
});

test('missing message id falls back to provider id and still dedupes', async () => {
  const { pool, close } = await setup();
  await ingestMessage(pool, base({ rfcMessageId: null }));
  const r = await ingestMessage(pool, base({ rfcMessageId: null }));
  assert.equal(r.duplicate, true);
  await close();
});

test('same provider id in two different stores is not a duplicate', async () => {
  const { pool, close } = await setup();
  await ingestMessage(pool, base({ providerMessageId: 'uid-7', rfcMessageId: '<a7@x>' }));
  const r = await ingestMessage(pool, base({ storeId: 2, providerThreadId: null, providerMessageId: 'uid-7', rfcMessageId: '<b7@x>' }));
  assert.equal(r.duplicate, false);
  assert.equal(await count(pool, 'messages'), 2);
  await close();
});
