export function readOnlyGuard(env) {
  const on = String(env?.SERVICE_READ_ONLY) === 'true';
  return (req, res, next) => {
    if (on && req.method !== 'GET' && req.method !== 'HEAD' && !req.originalUrl.startsWith('/auth/')) {
      return res.status(423).json({ error: 'read_only' });
    }
    next();
  };
}

export function loadUser(pool) {
  return async (req, res, next) => {
    req.user = null;
    if (req.session?.userId) {
      const { rows } = await pool.query('select id, client_id, email, name, role, approved, totp_enabled, theme, text_size from users where id=$1', [req.session.userId]);
      if (rows[0]?.approved) req.user = rows[0];
    }
    next();
  };
}

export function requireUser(req, res, next) {
  if (!req.user || !req.session?.twoFactorOk) return res.status(401).json({ error: 'auth' });
  next();
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) return res.status(403).json({ error: 'forbidden' });
    next();
  };
}

export function writersOnly(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  return requireRole('admin', 'agent')(req, res, next);
}
