import express from 'express';
import { endStatus } from '../team/routes.js';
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
    const t = now();
    const { rows } = await pool.query('select totp_secret_enc, totp_fails, totp_locked_until, totp_last_step from users where id=$1', [req.user.id]);
    const u = rows[0];
    if (u.totp_locked_until && t < new Date(u.totp_locked_until)) return res.status(429).json({ error: 'locked' });
    const check = u.totp_secret_enc ? await checkCode(decrypt(u.totp_secret_enc), req.body?.code) : { valid: false };
    const replay = check.valid && u.totp_last_step !== null && check.timeStep <= Number(u.totp_last_step);
    if (!check.valid || replay) {
      const fails = (u.totp_locked_until && t >= new Date(u.totp_locked_until) ? 0 : u.totp_fails) + 1;
      const lock = fails >= MAX_FAILS ? new Date(t.getTime() + LOCK_MS) : null;
      await pool.query('update users set totp_fails=$2, totp_locked_until=$3 where id=$1', [req.user.id, lock ? 0 : fails, lock]);
      await audit(pool, { userId: req.user.id, action: '2fa_failed' });
      return res.status(401).json({ error: 'bad_code' });
    }
    await pool.query('update users set totp_enabled=true, totp_fails=0, totp_locked_until=null, totp_last_step=$2 where id=$1', [req.user.id, check.timeStep]);
    req.session.twoFactorOk = true;
    res.json({ ok: true });
  });

  const twoFactorRequired = async () => (await pool.query('select require_2fa from branding where client_id=1')).rows[0]?.require_2fa === true;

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
    const required = await twoFactorRequired();
    req.session.twoFactorOk = !required;
    if (profile.name) await pool.query("update users set name=$2 where id=$1 and name=''", [u.id, profile.name]);
    await audit(pool, { userId: u.id, action: 'login' });
    res.json(required ? { needs2fa: true, enrolled: u.totp_enabled } : { needs2fa: false });
  });

  r.get('/config', (req, res) => res.json({ googleClientId: env?.GOOGLE_CLIENT_ID || '', sendMode: env?.SEND_MODE === 'live' ? 'live' : 'draft', readOnly: String(env?.SERVICE_READ_ONLY) === 'true' }));

  r.post('/logout', async (req, res) => {
    if (req.user) await endStatus(pool, req.user.id).catch(() => {});
    req.session.destroy(() => res.status(204).end());
  });

  r.get('/me', async (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'auth' });
    const u = req.user;
    res.json({ id: u.id, email: u.email, name: u.name, role: u.role, theme: u.theme, textSize: u.text_size, twoFactorOk: !!req.session.twoFactorOk, twoFactorRequired: await twoFactorRequired(), enrolled: u.totp_enabled });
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
