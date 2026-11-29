import express from 'express';
import { audit } from '../audit.js';
import { encrypt, decrypt } from '../lib/crypto.js';
import { newSecret, enrolment, checkCode } from './totp.js';

const MAX_FAILS = 5;
const LOCK_MS = 10 * 60 * 1000;

export function authRoutes({ pool, google, env, now = () => new Date() }) {
  const r = express.Router();
  const signedIn = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'auth' }));

  r.post('/2fa/setup', signedIn, async (req, res) => {
    if (req.user.totp_enabled) return res.status(409).json({ error: 'already_enabled' });
    const secret = newSecret();
    await pool.query('update users set totp_secret_enc=$2 where id=$1', [req.user.id, encrypt(secret)]);
    const { rows } = await pool.query('select company_name from branding where client_id=$1', [req.user.client_id]);
    res.json(await enrolment(secret, req.user.email, rows[0]?.company_name || 'Support Desk'));
  });

  r.post('/2fa/verify', signedIn, async (req, res) => {
    const t = now().getTime();
    if (req.session.lockUntil && t < req.session.lockUntil) return res.status(429).json({ error: 'locked' });
    if (req.session.lockUntil && t >= req.session.lockUntil) { req.session.lockUntil = null; req.session.fails = 0; }
    const { rows } = await pool.query('select totp_secret_enc from users where id=$1', [req.user.id]);
    const enc = rows[0]?.totp_secret_enc;
    const ok = enc ? await checkCode(decrypt(enc), req.body?.code) : false;
    if (!ok) {
      req.session.fails = (req.session.fails || 0) + 1;
      if (req.session.fails >= MAX_FAILS) req.session.lockUntil = t + LOCK_MS;
      await audit(pool, { userId: req.user.id, action: '2fa_failed' });
      return res.status(401).json({ error: 'bad_code' });
    }
    if (!req.user.totp_enabled) await pool.query('update users set totp_enabled=true where id=$1', [req.user.id]);
    req.session.fails = 0; req.session.lockUntil = null;
    req.session.twoFactorOk = true;
    res.json({ ok: true });
  });

  r.post('/google', async (req, res) => {
    let profile;
    try { profile = await google.verifyIdToken(String(req.body?.credential || '')); }
    catch { return res.status(401).json({ error: 'bad_token' }); }
    const { rows } = await pool.query('select id, approved, totp_enabled from users where client_id=1 and lower(email)=lower($1)', [profile.email]);
    const u = rows[0];
    if (!u || !u.approved) {
      await audit(pool, { action: 'login_denied', detail: { email: profile.email } });
      return res.status(403).json({ error: 'not_approved' });
    }
    await new Promise((ok, fail) => req.session.regenerate((e) => (e ? fail(e) : ok())));
    req.session.userId = u.id;
    req.session.twoFactorOk = false;
    if (profile.name) await pool.query("update users set name=$2 where id=$1 and name=''", [u.id, profile.name]);
    await audit(pool, { userId: u.id, action: 'login' });
    res.json({ needs2fa: true, enrolled: u.totp_enabled });
  });

  r.get('/config', (req, res) => res.json({ googleClientId: env?.GOOGLE_CLIENT_ID || '', sendMode: env?.SEND_MODE === 'live' ? 'live' : 'draft', readOnly: String(env?.SERVICE_READ_ONLY) === 'true' }));

  r.post('/logout', (req, res) => { req.session.destroy(() => res.status(204).end()); });

  r.get('/me', (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'auth' });
    const u = req.user;
    res.json({ id: u.id, email: u.email, name: u.name, role: u.role, theme: u.theme, textSize: u.text_size, twoFactorOk: !!req.session.twoFactorOk, enrolled: u.totp_enabled });
  });

  if (env?.NODE_ENV === 'test') {
    r.post('/test-login', async (req, res) => {
      const { email, role = 'agent', name = '' } = req.body || {};
      const { rows } = await pool.query(
        `insert into users (email, name, role, approved, totp_enabled) values ($1,$2,$3,true,true)
         on conflict (client_id, lower(email)) do update set role=excluded.role returning id`, [email, name, role]);
      req.session.userId = rows[0].id;
      req.session.twoFactorOk = true;
      res.json({ id: rows[0].id });
    });
  }
  return r;
}
