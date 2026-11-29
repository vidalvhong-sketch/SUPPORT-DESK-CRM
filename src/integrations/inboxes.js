import express from 'express';
import { requireRole } from '../auth/middleware.js';
import { encrypt } from '../lib/crypto.js';
import crypto from 'node:crypto';

const OAUTH_TTL_MS = 10 * 60 * 1000;

const view = (i) => ({ id: i.id, storeId: i.store_id, provider: i.provider, address: i.address, imapHost: i.imap_host, imapPort: i.imap_port, smtpHost: i.smtp_host, smtpPort: i.smtp_port, username: i.username, lastSyncAt: i.last_sync_at, lastError: i.last_error });

export function inboxRoutes({ pool, mail }) {
  const r = express.Router();
  const admin = requireRole('admin');
  r.get('/inboxes', admin, async (req, res) => {
    const { rows } = await pool.query('select * from inboxes where client_id=$1 order by store_id', [req.user.client_id]);
    res.json({ inboxes: rows.map(view) });
  });
  r.post('/inboxes/imap', admin, async (req, res) => {
    const b = req.body || {};
    for (const f of ['address', 'imapHost', 'smtpHost', 'username', 'password']) if (!b[f] || typeof b[f] !== 'string') return res.status(400).json({ error: 'invalid', field: f });
    const store = await pool.query('select id from stores where id=$1 and client_id=$2', [b.storeId, req.user.client_id]);
    if (!store.rowCount) return res.status(400).json({ error: 'invalid', field: 'storeId' });
    const imapPort = Number(b.imapPort || 993), smtpPort = Number(b.smtpPort || 465);
    try { await mail.testImap({ imap_host: b.imapHost, imap_port: imapPort, username: b.username, password: b.password }); }
    catch { return res.status(400).json({ error: 'login_failed' }); }
    const { rows } = await pool.query(`insert into inboxes (client_id, store_id, provider, address, imap_host, imap_port, smtp_host, smtp_port, username, password_enc)
      values ($1,$2,'imap',$3,$4,$5,$6,$7,$8,$9)
      on conflict (store_id) do update set provider='imap', address=excluded.address, imap_host=excluded.imap_host, imap_port=excluded.imap_port,
        smtp_host=excluded.smtp_host, smtp_port=excluded.smtp_port, username=excluded.username, password_enc=excluded.password_enc,
        google_refresh_token_enc=null, sync_cursor=null, last_error=null returning id`,
      [req.user.client_id, b.storeId, b.address.trim(), b.imapHost.trim(), imapPort, b.smtpHost.trim(), smtpPort, b.username.trim(), encrypt(b.password)]);
    res.status(201).json({ id: rows[0].id });
  });
  // Reply settings for a store that forwards its mail in: SMTP only, nothing is polled.
  r.post('/inboxes/forward', admin, async (req, res) => {
    const b = req.body || {};
    for (const f of ['address', 'smtpHost', 'username', 'password']) if (!b[f] || typeof b[f] !== 'string') return res.status(400).json({ error: 'invalid', field: f });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.address.trim())) return res.status(400).json({ error: 'invalid', field: 'address' });
    const store = await pool.query('select id from stores where id=$1 and client_id=$2', [b.storeId, req.user.client_id]);
    if (!store.rowCount) return res.status(400).json({ error: 'invalid', field: 'storeId' });
    const smtpPort = Number(b.smtpPort || 465);
    try { await mail.testSmtp({ smtp_host: b.smtpHost.trim(), smtp_port: smtpPort, username: b.username.trim(), password: b.password }); }
    catch { return res.status(400).json({ error: 'login_failed' }); }
    const { rows } = await pool.query(`insert into inboxes (client_id, store_id, provider, address, smtp_host, smtp_port, username, password_enc)
      values ($1,$2,'forward',$3,$4,$5,$6,$7)
      on conflict (store_id) do update set provider='forward', address=excluded.address, imap_host=null, imap_port=null,
        smtp_host=excluded.smtp_host, smtp_port=excluded.smtp_port, username=excluded.username, password_enc=excluded.password_enc,
        google_refresh_token_enc=null, sync_cursor=null, last_error=null returning id`,
      [req.user.client_id, b.storeId, b.address.trim(), b.smtpHost.trim(), smtpPort, b.username.trim(), encrypt(b.password)]);
    res.status(201).json({ id: rows[0].id });
  });
  r.delete('/inboxes/:id', admin, async (req, res) => {
    await pool.query('delete from inboxes where id=$1 and client_id=$2', [req.params.id, req.user.client_id]);
    res.status(204).end();
  });
  return r;
}

export function googleMailRoutes({ pool, google, env }) {
  const r = express.Router();
  r.use((req, res, next) => {
    if (!req.user || !req.session?.twoFactorOk) return res.status(401).json({ error: 'auth' });
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'forbidden' });
    next();
  });
  r.get('/start', async (req, res) => {
    const store = await pool.query('select id from stores where id=$1 and client_id=$2', [req.query.storeId, req.user.client_id]);
    if (!store.rowCount) return res.status(400).json({ error: 'invalid', field: 'storeId' });
    const nonce = crypto.randomBytes(24).toString('base64url');
    req.session.mailOAuth = { nonce, storeId: store.rows[0].id, exp: Date.now() + OAUTH_TTL_MS };
    res.redirect(google.mailConsentUrl(nonce));
  });
  r.get('/callback', async (req, res) => {
    const pending = req.session.mailOAuth;
    delete req.session.mailOAuth;
    const given = Buffer.from(String(req.query.state || ''));
    const ok = pending && Date.now() < pending.exp && given.length === Buffer.byteLength(pending.nonce)
      && crypto.timingSafeEqual(given, Buffer.from(pending.nonce));
    if (!ok || !req.query.code) return res.status(400).json({ error: 'bad_state' });
    const storeId = pending.storeId;
    const { refreshToken, email } = await google.exchangeMailCode(String(req.query.code));
    if (!refreshToken) return res.status(400).json({ error: 'no_refresh_token' });
    await pool.query(`insert into inboxes (client_id, store_id, provider, address, google_refresh_token_enc) values ($1,$2,'google',$3,$4)
      on conflict (store_id) do update set provider='google', address=excluded.address, google_refresh_token_enc=excluded.google_refresh_token_enc,
        password_enc=null, imap_host=null, smtp_host=null, username=null, sync_cursor=null, last_error=null`,
      [req.user.client_id, storeId, email, encrypt(refreshToken)]);
    res.redirect('/#integrations');
  });
  return r;
}
