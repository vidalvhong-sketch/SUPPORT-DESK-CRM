import express from 'express';
import multer from 'multer';
import { requireRole } from '../auth/middleware.js';

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const LIMITS = { logo: 2 * 1024 * 1024, background: 5 * 1024 * 1024 };
const THEMES = ['light', 'dark', 'coffee'];
const SIZES = ['small', 'normal', 'large'];
const ROLES = ['admin', 'agent', 'observer', 'chargeback', 'manager'];

export function publicBrandingRoutes({ pool }) {
  const r = express.Router();
  r.get('/branding', async (req, res) => {
    const { rows } = await pool.query('select company_name, accent, business_type, reply_qa, require_2fa, csat_enabled, csat_delay_minutes, logo is not null as has_logo, background is not null as has_bg from branding where client_id=1');
    const b = rows[0];
    res.json({ companyName: b.company_name, accent: b.accent, businessType: b.business_type, replyQa: b.reply_qa, requireTwoFactor: b.require_2fa, csatEnabled: b.csat_enabled, csatDelayMinutes: b.csat_delay_minutes, hasLogo: b.has_logo, hasBackground: b.has_bg });
  });
  for (const kind of ['logo', 'background']) {
    r.get(`/branding/${kind}`, async (req, res) => {
      const { rows } = await pool.query(`select ${kind} as data, ${kind}_type as type from branding where client_id=1`);
      if (!rows[0]?.data) return res.status(404).json({ error: 'not_found' });
      res.set('Content-Type', rows[0].type).set('Cache-Control', 'no-cache').send(rows[0].data);
    });
  }
  return r;
}

export function settingsRoutes({ pool }) {
  const r = express.Router();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: LIMITS.background, files: 2 } })
    .fields([{ name: 'logo', maxCount: 1 }, { name: 'background', maxCount: 1 }]);

  r.put('/branding', requireRole('admin'), (req, res, next) => {
    upload(req, res, (err) => (err ? res.status(400).json({ error: 'invalid', field: err.field || 'file' }) : next()));
  }, async (req, res) => {
    const sets = []; const vals = [];
    if (req.body.companyName !== undefined) {
      const name = String(req.body.companyName).trim();
      if (name.length < 1 || name.length > 80) return res.status(400).json({ error: 'invalid', field: 'companyName' });
      vals.push(name); sets.push(`company_name=$${vals.length}`);
    }
    if (req.body.accent !== undefined) {
      if (!/^#[0-9a-fA-F]{6}$/.test(req.body.accent)) return res.status(400).json({ error: 'invalid', field: 'accent' });
      vals.push(req.body.accent); sets.push(`accent=$${vals.length}`);
    }
    if (req.body.businessType !== undefined) {
      if (!['ecommerce', 'general'].includes(req.body.businessType)) return res.status(400).json({ error: 'invalid', field: 'businessType' });
      vals.push(req.body.businessType); sets.push(`business_type=$${vals.length}`);
    }
    if (req.body.replyQa !== undefined) {
      if (!['true', 'false', true, false].includes(req.body.replyQa)) return res.status(400).json({ error: 'invalid', field: 'replyQa' });
      vals.push(String(req.body.replyQa) === 'true'); sets.push(`reply_qa=$${vals.length}`);
    }
    if (req.body.requireTwoFactor !== undefined) {
      if (!['true', 'false', true, false].includes(req.body.requireTwoFactor)) return res.status(400).json({ error: 'invalid', field: 'requireTwoFactor' });
      vals.push(String(req.body.requireTwoFactor) === 'true'); sets.push(`require_2fa=$${vals.length}`);
    }
    if (req.body.csatEnabled !== undefined) {
      if (!['true', 'false', true, false].includes(req.body.csatEnabled)) return res.status(400).json({ error: 'invalid', field: 'csatEnabled' });
      const on = String(req.body.csatEnabled) === 'true';
      vals.push(on); sets.push(`csat_enabled=$${vals.length}`);
      if (on) sets.push('csat_enabled_at=case when csat_enabled then csat_enabled_at else now() end');
    }
    if (req.body.csatDelayMinutes !== undefined) {
      const m = Number(req.body.csatDelayMinutes);
      if (!Number.isInteger(m) || m < 0 || m > 10080) return res.status(400).json({ error: 'invalid', field: 'csatDelayMinutes' });
      vals.push(m); sets.push(`csat_delay_minutes=$${vals.length}`);
    }
    for (const kind of ['logo', 'background']) {
      const f = req.files?.[kind]?.[0];
      if (!f) continue;
      if (!IMAGE_TYPES.includes(f.mimetype) || f.size > LIMITS[kind]) return res.status(400).json({ error: 'invalid', field: kind });
      vals.push(f.buffer); sets.push(`${kind}=$${vals.length}`);
      vals.push(f.mimetype); sets.push(`${kind}_type=$${vals.length}`);
    }
    if (sets.length) await pool.query(`update branding set ${sets.join(', ')} where client_id=1`, vals);
    res.json({ ok: true });
  });

  r.put('/me/prefs', async (req, res) => {
    const { theme, textSize } = req.body || {};
    if (!THEMES.includes(theme) || !SIZES.includes(textSize)) return res.status(400).json({ error: 'invalid' });
    await pool.query('update users set theme=$2, text_size=$3 where id=$1', [req.user.id, theme, textSize]);
    res.json({ theme, textSize });
  });

  r.get('/users', requireRole('admin'), async (req, res) => {
    const { rows } = await pool.query('select id, email, name, role, approved, totp_enabled from users where client_id=$1 order by lower(email)', [req.user.client_id]);
    res.json({ users: rows.map((u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, approved: u.approved, twoFactorEnabled: u.totp_enabled })) });
  });

  r.post('/users', requireRole('admin'), async (req, res) => {
    const { email, name = '', role = 'agent', approved = true } = req.body || {};
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email || ''))) return res.status(400).json({ error: 'invalid', field: 'email' });
    if (!ROLES.includes(role)) return res.status(400).json({ error: 'invalid', field: 'role' });
    try {
      const { rows } = await pool.query('insert into users (client_id, email, name, role, approved) values ($1,$2,$3,$4,$5) returning id', [req.user.client_id, email.trim(), name, role, !!approved]);
      res.status(201).json({ id: rows[0].id });
    } catch (e) {
      if (e.code === '23505') return res.status(409).json({ error: 'exists' });
      throw e;
    }
  });

  r.patch('/users/:id', requireRole('admin'), async (req, res) => {
    const id = Number(req.params.id);
    const { rows } = await pool.query('select id, role, approved from users where id=$1 and client_id=$2', [id, req.user.client_id]);
    if (!rows[0]) return res.status(404).json({ error: 'not_found' });
    const next = { name: req.body.name, role: req.body.role ?? rows[0].role, approved: req.body.approved ?? rows[0].approved };
    if (!ROLES.includes(next.role)) return res.status(400).json({ error: 'invalid', field: 'role' });
    const losingAdmin = rows[0].role === 'admin' && rows[0].approved && (next.role !== 'admin' || !next.approved);
    if (losingAdmin) {
      const { rows: c } = await pool.query("select count(*)::int n from users where client_id=$1 and role='admin' and approved", [req.user.client_id]);
      if (c[0].n <= 1) return res.status(409).json({ error: 'last_admin' });
    }
    await pool.query('update users set role=$2, approved=$3, name=coalesce($4, name) where id=$1', [id, next.role, !!next.approved, next.name ?? null]);
    res.json({ ok: true });
  });
  return r;
}
