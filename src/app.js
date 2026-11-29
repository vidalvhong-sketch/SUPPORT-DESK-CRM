import express from 'express';
import helmet from 'helmet';
import session from 'express-session';
import connectPg from 'connect-pg-simple';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OAuth2Client } from 'google-auth-library';
import { authRoutes } from './auth/routes.js';
import { publicBrandingRoutes, settingsRoutes } from './settings/routes.js';
import { storeRoutes } from './integrations/stores.js';
import { readOnlyGuard, loadUser, requireUser, writersOnly } from './auth/middleware.js';

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../public');

function realGoogle(clientId) {
  const client = new OAuth2Client(clientId);
  return {
    async verifyIdToken(credential) {
      const ticket = await client.verifyIdToken({ idToken: credential, audience: clientId });
      const p = ticket.getPayload();
      if (!p.email_verified) throw new Error('email not verified');
      return { email: p.email, name: p.name || '' };
    },
  };
}

export function createApp(deps) {
  const env = { ...process.env, ...(deps.env || {}) };
  const { pool } = deps;
  const google = deps.google || realGoogle(env.GOOGLE_CLIENT_ID);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'img-src': ["'self'", 'data:', 'blob:'],
        'script-src': ["'self'", 'https://accounts.google.com/gsi/client'],
        'frame-src': ['https://accounts.google.com'],
        'connect-src': ["'self'", 'https://accounts.google.com'],
        'style-src': ["'self'", 'https://accounts.google.com/gsi/style', 'https://fonts.googleapis.com'],
        'font-src': ["'self'", 'https://fonts.gstatic.com'],
      },
    },
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  }));
  app.use(express.json({ limit: '1mb' }));

  app.get('/healthz', async (req, res) => {
    try { await pool.query('select 1'); res.json({ ok: true, db: true }); }
    catch { res.status(503).json({ ok: false, db: false }); }
  });

  const PgStore = connectPg(session);
  app.use(session({
    store: new PgStore({ pool, tableName: 'session', createTableIfMissing: false }),
    secret: env.SESSION_SECRET || 'dev-only-secret',
    resave: false, saveUninitialized: false, name: 'sd.sid',
    cookie: { httpOnly: true, sameSite: 'lax', secure: String(env.PUBLIC_URL || '').startsWith('https'), maxAge: 12 * 3600 * 1000 },
  }));
  app.use(readOnlyGuard(env));
  app.use(loadUser(pool));
  app.use('/auth', authRoutes({ pool, google, env, now: deps.now }));

  app.use('/api', publicBrandingRoutes({ pool }));
  const api = express.Router();
  api.use(requireUser);
  api.use(settingsRoutes({ pool })); // own role checks; observers may save their prefs
  api.use(writersOnly);
  api.use(storeRoutes({ pool, shopifyFetch: deps.shopifyFetch || fetch }));
  app.locals.api = api;
  if (deps.mountApi) deps.mountApi(api, { pool, env, deps });
  app.use('/api', api);
  app.use('/api', (req, res) => res.status(404).json({ error: 'not_found' }));

  app.use(express.static(publicDir));
  return app;
}
