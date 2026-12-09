import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import express from 'express';
import 'express-async-errors';
import helmet from 'helmet';
import session from 'express-session';
import connectPg from 'connect-pg-simple';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authRoutes } from './auth/routes.js';
import { publicBrandingRoutes, settingsRoutes } from './settings/routes.js';
import { storeRoutes } from './integrations/stores.js';
import { inboxRoutes, googleMailRoutes } from './integrations/inboxes.js';
import { realGoogle } from './integrations/google.js';
import { realMail } from './mail/real.js';
import { inboundRoutes } from './mail/inbound.js';
import { attachmentRoutes } from './mail/attachments.js';
import { createEventHub } from './events.js';
import { csatRoutes } from './csat/routes.js';
import { reportsRoutes } from './reports/routes.js';
import { disputeRoutes } from './disputes/routes.js';
import { refundRoutes } from './refunds/routes.js';
import { teamRoutes } from './team/routes.js';
import { folderRoutes } from './folders/routes.js';
import { approvalRoutes } from './approvals/routes.js';
import { chatPublicRoutes, chatAdminRoutes } from './chat/routes.js';
import { telnyxWebhookRoutes, telnyxAppRoutes } from './telnyx/routes.js';
import { callHandlers, phoneRoutes } from './telnyx/calls.js';
import multer from 'multer';
import { sendReply, sendForward, SendError } from './mail/send.js';
import { ticketRoutes } from './tickets/routes.js';
import { presenceRoutes, newerTeammateReply } from './tickets/presence.js';
import { macroRoutes } from './macros.js';
import { replyDeskRoutes } from './replydesk/routes.js';
import { replyDeskPageRoutes } from './replydesk/desk.js';
import { realAi } from './replydesk/ai.js';
import { readOnlyGuard, loadUser, requireUser, writersOnly } from './auth/middleware.js';

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../public');

export function createApp(deps) {
  const env = { ...process.env, ...(deps.env || {}) };
  const { pool } = deps;
  if (env.NODE_ENV === 'production') {
    if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 16) throw new Error('SESSION_SECRET must be set (16+ characters) in production');
    if (Buffer.from(env.SECRET_KEY || '', 'base64').length !== 32) throw new Error('SECRET_KEY must be set to 32 random bytes (base64) in production');
  }
  const google = deps.google || realGoogle(env);
  const mail = deps.mail || realMail(google);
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
        'connect-src': ["'self'", 'https://accounts.google.com', 'wss://rtc.telnyx.com'], // the browser phone talks to Telnyx
        'media-src': ["'self'", 'blob:'],
        'style-src': ["'self'", 'https://accounts.google.com/gsi/style', 'https://fonts.googleapis.com'],
        'font-src': ["'self'", 'https://fonts.gstatic.com'],
      },
    },
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  }));
  app.use('/telnyx', telnyxWebhookRoutes({ pool, env, handlers: callHandlers({ pool, env, telnyxFetch: deps.telnyxFetch }) })); // before the JSON parser: Telnyx signs the raw body
  app.use(express.json({ limit: '1mb' }));

  // The browser phone's library, served from this site (no outside script host).
  app.get('/vendor/telnyx-webrtc.js', (req, res) => res.type('application/javascript').set('Cache-Control', 'public, max-age=86400').sendFile(require.resolve('@telnyx/webrtc/lib/bundle.js')));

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
  app.use('/inbound', inboundRoutes({ pool, env }));
  app.use('/chat/api', chatPublicRoutes({ pool })); // the chat bubble on the stores' websites (no login)
  app.get('/chat/widget.js', (req, res, next) => { res.set({ 'Cross-Origin-Resource-Policy': 'cross-origin', 'Access-Control-Allow-Origin': '*' }); next(); });
  app.use('/csat', csatRoutes({ pool }));
  app.use(loadUser(pool));
  app.use('/auth/google-mail', googleMailRoutes({ pool, google, env }));
  app.use('/auth', authRoutes({ pool, google, env, now: deps.now }));

  app.use('/api', publicBrandingRoutes({ pool }));
  const api = express.Router();
  api.use(requireUser);
  api.use(settingsRoutes({ pool })); // own role checks; observers may save their prefs
  api.use(reportsRoutes({ pool }));
  api.use(teamRoutes({ pool })); // status + heartbeat for everyone signed in; team view for admins and view-only
  api.use(disputeRoutes({ pool })); // own role checks: admins and the chargeback team edit
  api.use(folderRoutes({ pool })); // everyone sees folders; admins manage them
  api.use(approvalRoutes({ pool })); // store managers and admins decide refund requests
  api.use(chatAdminRoutes({ pool, env })); // admins switch the chat bubble on per store
  api.use(telnyxAppRoutes({ pool, env, telnyxFetch: deps.telnyxFetch }));
  api.use(phoneRoutes({ pool, env, telnyxFetch: deps.telnyxFetch }));
  const events = createEventHub({ pool });
  api.get('/events', (req, res) => events.handle(req, res));
  api.use(writersOnly);
  api.use(inboxRoutes({ pool, mail }));
  const replyFiles = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 5 } }).array('files', 5);
  api.post('/tickets/:id/reply', (req, res, next) => {
    if (!req.is('multipart/form-data')) return next();
    replyFiles(req, res, (err) => {
      if (!err) return next();
      const code = err.code === 'LIMIT_FILE_SIZE' ? 'file_too_large' : ['LIMIT_FILE_COUNT', 'LIMIT_UNEXPECTED_FILE'].includes(err.code) ? 'too_many_files' : 'invalid';
      res.status(400).json({ error: code });
    });
  }, async (req, res) => {
    try {
      const attachments = (req.files || []).map((f) => ({ filename: f.originalname, contentType: f.mimetype, content: f.buffer, size: f.size }));
      const close = req.body?.close === true || req.body?.close === 'true';
      const seen = Number(req.body?.seenMessageId);
      const force = req.body?.force === true || req.body?.force === 'true';
      if (Number.isInteger(seen) && seen > 0 && !force) {
        const clash = await newerTeammateReply(pool, Number(req.params.id), seen, req.user.id);
        if (clash) return res.status(409).json({ error: 'collision', by: clash.by, at: clash.created_at });
      }
      const r = await sendReply({ pool, mail, env }, { ticketId: Number(req.params.id), userId: req.user.id, body: req.body?.body, close, clientId: req.user.client_id, attachments });
      const qaCheckId = Number(req.body?.qaCheckId);
      if (Number.isInteger(qaCheckId) && qaCheckId > 0) {
        await pool.query(`update policy_checks set message_id=$4, outcome=case when result->>'verdict'='review' then 'sent_with_issues' else 'sent' end
          where id=$1 and client_id=$2 and ticket_id=$3 and kind='qa' and message_id is null`, [qaCheckId, req.user.client_id, Number(req.params.id), r.messageId]);
      }
      res.json(r);
    } catch (e) {
      if (e instanceof SendError) return res.status({ empty: 400, not_found: 404, no_inbox: 409 }[e.code]).json({ error: e.code });
      console.error('send failed', e);
      res.status(502).json({ error: 'send_failed' });
    }
  });
  api.post('/tickets/:id/forward', async (req, res) => {
    try {
      res.json(await sendForward({ pool, mail, env }, { ticketId: Number(req.params.id), userId: req.user.id, to: req.body?.to, body: req.body?.body, clientId: req.user.client_id }));
    } catch (e) {
      if (e instanceof SendError) return e.code === 'bad_to' ? res.status(400).json({ error: 'invalid', field: 'to' }) : res.status({ not_found: 404, no_inbox: 409 }[e.code] || 400).json({ error: e.code });
      console.error('forward failed', e);
      res.status(502).json({ error: 'send_failed' });
    }
  });
  api.use(ticketRoutes({ pool, mail, env }));
  api.use(presenceRoutes({ pool }));
  api.use(attachmentRoutes({ pool }));
  api.use(refundRoutes({ pool }));
  api.use(macroRoutes({ pool }));
  const ai = deps.ai || realAi({ apiKey: env.ANTHROPIC_API_KEY, model: env.ANTHROPIC_MODEL || 'claude-sonnet-5-5' });
  api.use(replyDeskPageRoutes({ pool, ai, aiReady: !!deps.ai || !!env.ANTHROPIC_API_KEY, shopifyFetch: deps.shopifyFetch || fetch, now: deps.now }));
  api.use(replyDeskRoutes({ pool, ai, shopifyFetch: deps.shopifyFetch || fetch, now: deps.now }));
  api.use(storeRoutes({ pool, shopifyFetch: deps.shopifyFetch || fetch, env }));
  app.locals.api = api;
  if (deps.mountApi) deps.mountApi(api, { pool, env, deps });
  app.use('/api', api);
  app.use('/api', (req, res) => res.status(404).json({ error: 'not_found' }));

  // no-cache = the browser re-checks each file (cheap, via ETag), so a new deploy shows up without a hard refresh
  app.use(express.static(publicDir, { setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.code === '23503' && req.method === 'DELETE') return res.status(409).json({ error: 'in_use' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'bad_json' });
    if (!(String(env.NODE_ENV) === 'test') || process.env.DEBUG_ERRORS) console.error(err);
    res.status(500).json({ error: 'server_error' });
  });
  return app;
}
