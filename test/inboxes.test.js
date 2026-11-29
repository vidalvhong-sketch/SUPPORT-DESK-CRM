import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp, loginAs } from './helpers.js';
import { syncAllInboxes } from '../src/mail/poller.js';
import { fetchGmail } from '../src/mail/gmail.js';
import { fetchImap } from '../src/mail/imap.js';
import { encrypt } from '../src/lib/crypto.js';

const RAW = (id, extra = '') => Buffer.from(`Message-ID: <${id}@x>\r\nFrom: Maria <maria@example.com>\r\nTo: support@purenyx.co\r\nSubject: Hello\r\nDate: Tue, 01 Dec 2026 10:00:00 +0000\r\n${extra}\r\nBody ${id}\r\n`);

async function withStore(extra) {
  const ctx = await buildApp(extra);
  await ctx.pool.query("insert into stores (id, name, shop_domain) values (1,'Purenyx','purenyx.myshopify.com'), (2,'Seora','seora.myshopify.com')");
  return ctx;
}
const imapBody = { storeId: 1, address: 'support@purenyx.co', imapHost: 'imap.zoho.com', imapPort: 993, smtpHost: 'smtp.zoho.com', smtpPort: 465, username: 'support@purenyx.co', password: 'app-pass-123' };

test('imap inbox saved only after login test', async () => {
  let fail = true;
  const { app, pool, close } = await withStore({ mail: { testImap: async () => { if (fail) throw new Error('AUTHENTICATIONFAILED'); } } });
  const admin = await loginAs(app, 'admin');
  const bad = await admin.post('/api/inboxes/imap').send(imapBody);
  assert.equal(bad.status, 400);
  assert.deepEqual(bad.body, { error: 'login_failed' });
  assert.equal((await pool.query('select count(*)::int n from inboxes')).rows[0].n, 0);
  fail = false;
  const ok = await admin.post('/api/inboxes/imap').send(imapBody);
  assert.equal(ok.status, 201);
  await close();
});

test('password never returned', async () => {
  const { app, close } = await withStore({ mail: { testImap: async () => {} } });
  const admin = await loginAs(app, 'admin');
  await admin.post('/api/inboxes/imap').send(imapBody);
  const list = await admin.get('/api/inboxes');
  assert.equal(list.status, 200);
  assert.equal(JSON.stringify(list.body).includes('app-pass-123'), false);
  assert.equal(list.body.inboxes[0].provider, 'imap');
  assert.equal(list.body.inboxes[0].storeId, 1);
  await close();
});

test('google mail callback stores encrypted refresh token', async () => {
  const { app, pool, close } = await withStore({ google: { verifyIdToken: async () => ({}), mailConsentUrl: (state) => `https://accounts.google.com/o?state=${state}`, exchangeMailCode: async (code) => ({ refreshToken: 'rt-' + code, email: 'support@purenyx.co' }) } });
  const admin = await loginAs(app, 'admin');
  const start = await admin.get('/auth/google-mail/start?storeId=1');
  assert.equal(start.status, 302);
  const state = new URL(start.headers.location).searchParams.get('state');
  const forged = await admin.get(`/auth/google-mail/callback?code=abc&state=2.bad`);
  assert.equal(forged.status, 400);
  const again = await admin.get('/auth/google-mail/start?storeId=1');
  const state2 = new URL(again.headers.location).searchParams.get('state');
  const cb = await admin.get(`/auth/google-mail/callback?code=abc&state=${encodeURIComponent(state2)}`);
  assert.equal(cb.status, 302);
  const { rows } = await pool.query('select provider, address, google_refresh_token_enc from inboxes');
  assert.equal(rows[0].provider, 'google');
  assert.equal(rows[0].address, 'support@purenyx.co');
  assert.ok(rows[0].google_refresh_token_enc.startsWith('v1:'));
  const agent = await loginAs(app, 'agent');
  assert.equal((await agent.get('/auth/google-mail/start?storeId=1')).status, 403);
  await close();
});

test('one failing inbox does not stop others in syncAllInboxes', async () => {
  const { pool, close } = await withStore();
  await pool.query("insert into inboxes (store_id, provider, address) values (1,'imap','a@x.com'), (2,'imap','b@x.com')");
  const mail = { fetch: async (inbox) => {
    if (inbox.address === 'a@x.com') throw new Error('timeout');
    return { cursor: '42', messages: [{ direction: 'in', rfcMessageId: '<s1@x>', providerMessageId: '1', from: { email: 'c@x.com', name: 'C' }, to: 'b@x.com', subject: 'Hi', text: 'yo', date: new Date() }] };
  } };
  const res = await syncAllInboxes({ pool, mail });
  assert.deepEqual(res.map((r) => [r.ok, r.count ?? null]), [[false, null], [true, 1]]);
  const { rows } = await pool.query('select address, sync_cursor, last_error from inboxes order by id');
  assert.equal(rows[0].last_error, 'timeout');
  assert.equal(rows[1].sync_cursor, '42');
  assert.equal(rows[1].last_error, null);
  assert.equal((await pool.query('select store_id from tickets')).rows[0].store_id, 2);
  await close();
});

const json = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });

test('gmail first sync lists recent inbox mail and stores history cursor', async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    if (url.includes('/messages?')) return json({ messages: [{ id: 'g1', threadId: 't1' }] });
    if (url.includes('/profile')) return json({ historyId: '900' });
    if (url.includes('/messages/g1')) return json({ id: 'g1', threadId: 't1', labelIds: ['INBOX'], raw: RAW('a').toString('base64url') });
    return json({}, 404);
  };
  const r = await fetchGmail({ sync_cursor: null }, { getAccessToken: async () => 'tok', fetchImpl });
  assert.match(urls[0], /q=in%3Ainbox%20newer_than%3A7d|q=in%3Ainbox\+newer_than%3A7d/);
  assert.equal(r.cursor, '900');
  assert.equal(r.messages.length, 1);
  assert.deepEqual([r.messages[0].direction, r.messages[0].providerThreadId, r.messages[0].rfcMessageId, r.messages[0].from.email], ['in', 't1', '<a@x>', 'maria@example.com']);
});

test('gmail later sync reads history and marks sent mail outbound', async () => {
  const fetchImpl = async (url) => {
    if (url.includes('/history?')) return json({ historyId: '950', history: [{ messagesAdded: [{ message: { id: 'g2', threadId: 't1', labelIds: ['SENT'] } }, { message: { id: 'g3', threadId: 't9', labelIds: ['DRAFT'] } }] }] });
    if (url.includes('/messages/g2')) return json({ id: 'g2', threadId: 't1', labelIds: ['SENT'], raw: RAW('b').toString('base64url') });
    return json({}, 404);
  };
  const r = await fetchGmail({ sync_cursor: '900' }, { getAccessToken: async () => 'tok', fetchImpl });
  assert.equal(r.cursor, '950');
  assert.deepEqual(r.messages.map((m) => [m.providerMessageId, m.direction]), [['g2', 'out']]);
});

test('imap sync fetches uids above cursor', async () => {
  let searched;
  const client = {
    connect: async () => {}, logout: async () => {},
    getMailboxLock: async () => ({ release: () => {} }),
    search: async (q) => { searched = q; return [7, 8]; },
    async *fetch(uids) { for (const uid of uids) yield { uid, source: RAW('u' + uid) }; },
  };
  const r = await fetchImap({ sync_cursor: '0:6', address: 'support@purenyx.co', password_enc: encrypt('p') }, { connect: () => client });
  assert.deepEqual(searched, { uid: '7:*' });
  assert.equal(r.cursor, '0:8');
  assert.deepEqual(r.messages.map((m) => m.rfcMessageId), ['<u7@x>', '<u8@x>']);
});
