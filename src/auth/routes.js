import express from 'express';
import { audit } from '../audit.js';

export function authRoutes({ pool, google, env }) {
  const r = express.Router();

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
