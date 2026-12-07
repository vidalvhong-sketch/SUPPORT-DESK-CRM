import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { generateSync } from 'otplib';
import { buildApp, freshDb, loginAs, fakeGoogle } from './helpers.js';
import { ingestMessage } from '../src/mail/ingest.js';
import { syncAllInboxes } from '../src/mail/poller.js';
import { fetchGmail } from '../src/mail/gmail.js';
import { fetchImap } from '../src/mail/imap.js';
import { orderFacts, factsBlock } from '../src/replydesk/facts.js';
import { getGuidance } from '../src/replydesk/ai.js';
import { shopifyQuery } from '../src/integrations/shopify.js';
import { toCsv } from '../src/tickets/csv.js';
import { createApp } from '../src/app.js';
import { encrypt, decrypt } from '../src/lib/crypto.js';

const msg = (o = {}) => ({ clientId: 1, storeId: 1, direction: 'in', providerMessageId: 'p' + Math.random(), rfcMessageId: `<${Math.random()}@x>`, from: { email: 'c@x.com', name: 'C' }, to: 'x', subject: 's', text: 't', date: new Date(), ...o });

// C1
test('C1: NUL bytes are stripped instead of failing the insert', async () => {
  const { pool, close } = await freshDb();
  await pool.query("insert into stores (id, name, shop_domain) values (1,'P','p.myshopify.com')");
  await ingestMessage(pool, msg({ text: 'hello\u0000world', subject: 'a\u0000b', from: { email: 'c@x.com', name: 'C\u0000D' } }));
  const { rows } = await pool.query('select m.body_text, t.subject from messages m join tickets t on t.id=m.ticket_id');
  assert.deepEqual(rows[0], { body_text: 'helloworld', subject: 'ab' });
  await close();
});

test('C1: one bad message does not block the rest of the inbox', async () => {
  const { pool, close } = await freshDb();
  await pool.query("insert into stores (id, name, shop_domain) values (1,'P','p.myshopify.com')");
  await pool.query("insert into inboxes (store_id, provider, address) values (1,'imap','a@x.com')");
  const bad = msg({ providerMessageId: 'bad-1', from: null });
  const good = msg({ providerMessageId: 'good-1' });
  const mail = { fetch: async () => ({ cursor: '99', messages: [bad, good] }) };
  const [r] = await syncAllInboxes({ pool, mail });
  assert.equal(r.ok, true);
  assert.equal(r.count, 1);
  assert.equal(r.failed, 1);
  const inbox = (await pool.query('select sync_cursor, last_error from inboxes')).rows[0];
  assert.equal(inbox.sync_cursor, '99');
  assert.match(inbox.last_error, /1 message could not be imported/);
  assert.equal((await pool.query("select provider_message_id from failed_messages")).rows[0].provider_message_id, 'bad-1');
  await close();
});

// I1
const json = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });
const RAW = (id) => Buffer.from(`Message-ID: <${id}@x>\r\nFrom: m@x.com\r\nTo: s@x.com\r\nSubject: s\r\n\r\nb\r\n`).toString('base64url');
test('I1: gmail history and first-sync lists follow nextPageToken', async () => {
  const fetchImpl = async (url) => {
    if (url.includes('/history?') && !url.includes('pageToken')) return json({ historyId: '960', nextPageToken: 'h2', history: [{ messagesAdded: [{ message: { id: 'a', labelIds: ['INBOX'] } }] }] });
    if (url.includes('/history?') && url.includes('pageToken=h2')) return json({ historyId: '960', history: [{ messagesAdded: [{ message: { id: 'b', labelIds: ['INBOX'] } }] }] });
    const m = url.match(/messages\/(\w+)\?format=raw/);
    if (m) return json({ id: m[1], threadId: 't', labelIds: ['INBOX'], raw: RAW(m[1]) });
    return json({}, 404);
  };
  const r = await fetchGmail({ sync_cursor: '900' }, { getAccessToken: async () => 't', fetchImpl });
  assert.deepEqual(r.messages.map((x) => x.providerMessageId), ['a', 'b']);
  const listFetch = async (url) => {
    if (url.includes('/messages?') && !url.includes('pageToken')) return json({ messages: [{ id: 'c' }], nextPageToken: 'p2' });
    if (url.includes('/messages?') && url.includes('pageToken=p2')) return json({ messages: [{ id: 'd' }] });
    if (url.includes('/profile')) return json({ historyId: '1' });
    const m = url.match(/messages\/(\w+)\?format=raw/);
    if (m) return json({ id: m[1], threadId: 't', labelIds: ['INBOX'], raw: RAW(m[1]) });
    return json({}, 404);
  };
  const r2 = await fetchGmail({ sync_cursor: null }, { getAccessToken: async () => 't', fetchImpl: listFetch });
  assert.deepEqual(r2.messages.map((x) => x.providerMessageId), ['c', 'd']);
});

// I2
function fakeImap(uidValidity, uids, searchLog) {
  return { mailbox: { uidValidity }, connect: async () => {}, logout: async () => {}, getMailboxLock: async () => ({ release: () => {} }),
    search: async (q) => { searchLog.push(q); return uids; }, async *fetch(list) { for (const uid of list) yield { uid, source: Buffer.from(`Message-ID: <u${uid}-${uidValidity}@x>\r\nFrom: m@x.com\r\nSubject: s\r\n\r\nb\r\n`) }; } };
}
test('I2: imap ids include address and UIDVALIDITY, and a UIDVALIDITY change restarts the sync', async () => {
  const log = [];
  const r = await fetchImap({ sync_cursor: '5:6', address: 'S@X.com' }, { connect: () => fakeImap(5n, [7], log) });
  assert.deepEqual(log[0], { uid: '7:*' });
  assert.equal(r.messages[0].providerMessageId, 'imap:s@x.com:5:7');
  assert.equal(r.cursor, '5:7');
  const log2 = [];
  const r2 = await fetchImap({ sync_cursor: '5:7', address: 's@x.com' }, { connect: () => fakeImap(9n, [3], log2) });
  assert.ok(log2[0].since instanceof Date);
  assert.equal(r2.cursor, '9:3');
});

// I3
test('I3: a failed shopify lookup is not reported as no order', async () => {
  const results = [{ storeId: 1, storeName: 'Purenyx', ok: false, error: 'auth', orders: [] }, { storeId: 2, storeName: 'Seora', ok: true, customer: {}, orders: [{ name: '#9', createdAt: '2026-11-01T00:00:00Z', deliveredAt: null, total: {}, refunds: [] }] }];
  const f = orderFacts(results, 1, new Date('2026-12-01'));
  assert.deepEqual(f, { found: false, lookupFailed: ['Purenyx'] });
  assert.match(factsBlock(f), /Shopify lookup failed for: Purenyx/);
  assert.doesNotMatch(factsBlock(f), /No Shopify order found/);
});
test('I3: guidance confidence is forced low when the lookup failed', async () => {
  const g = await getGuidance({ complete: async () => JSON.stringify({ policySection: 'Refunds', applies: 'x', recommendedAction: 'y', confidence: 'high' }) },
    { storeName: 'P', policies: [{ section: 'Refunds', body: 'r' }], facts: { found: false, lookupFailed: ['P'] }, customerMessage: 'm' });
  assert.equal(g.confidence, 'low');
});

// I4
test('I4: a hanging Shopify store times out as unavailable', async () => {
  const hang = (url, opts) => new Promise((resolve, reject) => { if (opts.signal) opts.signal.addEventListener('abort', () => reject(opts.signal.reason)); });
  const store = { shop_domain: 'p.myshopify.com', shopify_token_enc: encrypt('t') };
  const t0 = Date.now();
  const guard = new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('no timeout'), { code: 'hung' })), 1500));
  await assert.rejects(Promise.race([shopifyQuery(store, '{shop{name}}', {}, hang, { timeoutMs: 50 }), guard]), (e) => e.code === 'unavailable');
  assert.ok(Date.now() - t0 < 2000);
});

// I5
test('I5: 2FA lockout survives signing in again, and a used code cannot be replayed', async () => {
  const google = fakeGoogle({ good: { email: 'ana@example.com', name: 'Ana' } });
  const { app, pool, close } = await buildApp({ google });
  await pool.query("insert into users (email, name, role, approved) values ('ana@example.com','Ana','agent',true)");
  await pool.query('update branding set require_2fa=true');
  const a = request.agent(app);
  await a.post('/auth/google').send({ credential: 'good' });
  await a.post('/auth/2fa/setup');
  const secret = decrypt((await pool.query('select totp_secret_enc from users')).rows[0].totp_secret_enc);
  const code = generateSync({ secret });
  assert.equal((await a.post('/auth/2fa/verify').send({ code })).status, 200);
  const b = request.agent(app);
  await b.post('/auth/google').send({ credential: 'good' });
  assert.equal((await b.post('/auth/2fa/verify').send({ code })).status, 401, 'replayed code must be rejected');
  for (let i = 0; i < 4; i++) await b.post('/auth/2fa/verify').send({ code: '000000' });
  const c = request.agent(app);
  await c.post('/auth/google').send({ credential: 'good' });
  const res = await c.post('/auth/2fa/verify').send({ code: '111111' });
  assert.equal(res.status, 429);
  await close();
});

// I6
test('I6: google-mail OAuth state is a single-use nonce bound to the session', async () => {
  const google = { verifyIdToken: async () => ({}), mailConsentUrl: (s) => `https://accounts.google.com/o?state=${s}`, exchangeMailCode: async () => ({ refreshToken: 'rt', email: 'evil@gmail.com' }) };
  const { app, pool, close } = await buildApp({ google });
  await pool.query("insert into stores (id, name, shop_domain) values (1,'P','p.myshopify.com')");
  const admin1 = await loginAs(app, 'admin', 'a1@example.com');
  const start = await admin1.get('/auth/google-mail/start?storeId=1');
  const state = new URL(start.headers.location).searchParams.get('state');
  const admin2 = await loginAs(app, 'admin', 'a2@example.com');
  assert.equal((await admin2.get(`/auth/google-mail/callback?code=x&state=${encodeURIComponent(state)}`)).status, 400, 'other session');
  assert.equal((await admin1.get(`/auth/google-mail/callback?code=x&state=${encodeURIComponent(state)}`)).status, 302);
  assert.equal((await admin1.get(`/auth/google-mail/callback?code=x&state=${encodeURIComponent(state)}`)).status, 400, 'reuse');
  await close();
});
test('I6: production refuses to start without SESSION_SECRET and SECRET_KEY', async () => {
  const { pool, close } = await freshDb();
  assert.throws(() => createApp({ pool, env: { NODE_ENV: 'production', SESSION_SECRET: '', SECRET_KEY: '' } }), /SESSION_SECRET/);
  assert.throws(() => createApp({ pool, env: { NODE_ENV: 'production', SESSION_SECRET: 'x'.repeat(32), SECRET_KEY: '' } }), /SECRET_KEY/);
  await close();
});

// I7
test('I7: csv cells starting with formula characters are neutralised', () => {
  const csv = toCsv([{ id: 1, store: 'P', channel: 'email', status: 'open', priority: 'normal', assignee: null, tags: [], customer: '@SUM(1)', email: 'x', subject: '=HYPERLINK("http://e")' }]);
  assert.match(csv, /"'=HYPERLINK\(""http:\/\/e""\)"/);
  assert.match(csv, /"'@SUM\(1\)"/);
});
