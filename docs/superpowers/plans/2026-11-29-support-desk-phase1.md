# Support Desk CRM — Phase 1 (Core Desk) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A hosted helpdesk where Purenyx's agents sign in with Google + 2FA, see email from 10 store inboxes as tickets in one queue with each customer's Shopify orders beside them, and reply with macros and policy-aware AI drafts — ready as a test link on Dec 18, 2026.

**Architecture:** One Node.js (Express) app serving a JSON API and a no-build vanilla-JS front end from `public/`, backed by PostgreSQL. Every external service (Google sign-in, Gmail, IMAP/SMTP, Shopify, Anthropic, clock) is passed into `createApp(deps)` so tests stub them. A 60-second poller pulls new mail from each inbox into tickets.

**Tech Stack:** Node 22 (ESM), Express 4, pg, express-session + connect-pg-simple, helmet, google-auth-library, imapflow, nodemailer, mailparser, html-to-text, otplib, qrcode, multer, @anthropic-ai/sdk; tests with `node --test` + supertest against a real local PostgreSQL 16; Playwright for one UI smoke test.

**Spec:** `docs/superpowers/specs/2026-11-29-support-desk-design.md` (source: https://claude.ai/artifact/XEQXXhz5dFxgwPqAQbZDYF)

## Global Constraints

- Every table has `client_id` (default 1, the Purenyx client); every query filters by it.
- Roles exactly `admin`, `agent`, `observer`; observers can never write.
- Sign in with Google (personal Gmail allowed) + required TOTP code; only admin-approved emails can sign in. No API route except `/auth/*`, `/healthz`, `/api/branding*` works without a 2FA-completed session.
- Themes exactly `light`, `dark`, `coffee`; text sizes exactly `small`, `normal`, `large`; stored per user.
- Branding per company: company name (1–80 chars), logo, background picture, accent `#RRGGBB`.
- Shopify is read-only: Admin GraphQL API version `2026-10`; no mutations anywhere.
- All tokens, passwords and refresh tokens are stored encrypted (AES-256-GCM, key from `SECRET_KEY`) and never returned by any API.
- Macro placeholders exactly `{{first_name}}` and `{{agent}}`.
- Dates and amounts shown in Reply Desk come from Shopify data, never from AI output.
- `SEND_MODE=draft` (default) saves replies as drafts in the store inbox instead of sending — the Dec 18 test link runs this way so Gorgias keeps answering customers. `SEND_MODE=live` sends.
- `SERVICE_READ_ONLY=true` makes every non-GET request outside `/auth/*` return 423 `{"error":"read_only"}` (non-payment pause); data is never deleted.
- Google Cloud project for Gmail access is created inside Purenyx's Google Workspace and set to Internal (avoids Google's 7-day token expiry for unverified apps); any inbox can alternatively connect via IMAP/SMTP with an app password.
- No inline scripts or styles in HTML (strict CSP); all server text rendered with `textContent` or escaped.
- Hosted on Vhong's Railway account; `npm start` runs migrations then the server.

## Review Focus

1. The same email fetched twice (poll overlap, retry after a crash) must not create a second message or ticket → test in Task 7.
2. A customer replying to a closed ticket must reopen that ticket, not start a new one → test in Task 7.
3. One store's Shopify token being wrong or rate-limited must not break the sidebar; other stores still show, with a per-store error → test in Task 5.
4. A customer with no Shopify order: the policy panel must say no order was found and the AI must not be given or produce invented dates → test in Task 11.
5. HTML-only or hostile emails (script tags, huge bodies) must be stored as plain text, capped, and never rendered as HTML → tests in Task 7 and Task 12.

---

### Task 1: Project skeleton, database, migrations, test harness

**Files:**
- Create: `package.json`, `.gitignore`, `.env.example`, `src/config.js`, `src/db/pool.js`, `src/db/migrate.js`, `migrations/001_init.sql`, `src/app.js`, `src/server.js`, `test/helpers.js`, `test/health.test.js`, `scripts/test-db.sh`

**Interfaces:**
- Produces: `createApp(deps: {pool, google?, mail?, shopifyFetch?, ai?, now?: () => Date, env?}) -> express.Application`; `getPool(url: string) -> pg.Pool`; `migrate(pool) -> Promise<void>` (runs `migrations/*.sql` in name order once, tracked in `schema_migrations`); test helpers `freshDb() -> Promise<{pool, close}>` (drops and recreates schema `public` in `TEST_DATABASE_URL`, then migrates) and `buildApp(overrides?) -> Promise<{app, pool, close}>`.

Schema in `001_init.sql` (all with `id serial primary key`, `client_id int not null default 1 references clients(id)` except `clients`):
`clients(name)` seeded with `(1,'Purenyx')`; `users(email, name, role check in ('admin','agent','observer'), approved bool default false, totp_secret_enc text, totp_enabled bool default false, theme text default 'light' check in ('light','dark','coffee'), text_size text default 'normal' check in ('small','normal','large'), created_at)` unique `(client_id, lower(email))`; `branding(client_id primary key, company_name text default 'Support Desk', accent text default '#0B6E64', logo bytea, logo_type text, background bytea, background_type text)` seeded for client 1; `stores(name, shop_domain, shopify_token_enc, signature text default '')`; `inboxes(store_id unique references stores, provider check in ('google','imap'), address, google_refresh_token_enc, imap_host, imap_port int, smtp_host, smtp_port int, username, password_enc, sync_cursor text, last_sync_at, last_error)`; `customers(email, name)` unique `(client_id, lower(email))`; `tickets(store_id, customer_id, channel check in ('email','call','chat','sms'), subject, status default 'open' check in ('open','pending','closed'), priority default 'normal' check in ('low','normal','high','urgent'), assignee_id references users, tags text[] default '{}', provider_thread_id, last_message_at, created_at, updated_at)`; `messages(ticket_id, direction check in ('in','out'), from_addr, to_addr, body_text, rfc_message_id, in_reply_to, provider_message_id, sent_by references users, mode text, created_at)` unique `(client_id, rfc_message_id)`; `notes(ticket_id, author_id, body, created_at)`; `macros(store_id null references stores, name, body)`; `policies(store_id, section, body, updated_at)` unique `(store_id, section)`; `policy_checks(ticket_id, kind check in ('guidance','qa'), input jsonb, result jsonb, created_by, created_at)`; `audit_log(user_id, action, detail jsonb, created_at)`; plus the `session` table from connect-pg-simple's `table.sql`.

- [ ] **Step 1:** `npm init`, set `"type":"module"`, scripts `start: node src/db/migrate.js && node src/server.js`, `test: node --test --test-concurrency=1 test/`; install the stack above and `supertest` as dev dependency.
- [ ] **Step 2:** `scripts/test-db.sh` initialises a cluster at `/tmp/sd-pg` with `/usr/lib/postgresql/16/bin/initdb`, starts it on port 55432, creates database `sd_test`; `.env.example` lists `DATABASE_URL, TEST_DATABASE_URL=postgres://localhost:55432/sd_test, SECRET_KEY, SESSION_SECRET, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, PUBLIC_URL, ANTHROPIC_API_KEY, ANTHROPIC_MODEL=claude-sonnet-5-5, BOOTSTRAP_ADMIN_EMAIL, SEND_MODE=draft, SERVICE_READ_ONLY=false`.
- [ ] **Step 3: Write the failing test** `test/health.test.js`:
```js
test('healthz reports ok and db reachable', async () => {
  const { app, close } = await buildApp();
  const res = await request(app).get('/healthz');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, db: true });
  await close();
});
test('migrations create every table with client_id', async () => {
  const { pool, close } = await freshDb();
  const { rows } = await pool.query(`select table_name from information_schema.tables t where table_schema='public' and table_name not in ('clients','schema_migrations','session','branding') and not exists (select 1 from information_schema.columns c where c.table_name=t.table_name and c.column_name='client_id')`);
  assert.deepEqual(rows, []);
  await close();
});
```
- [ ] **Step 4:** Run `bash scripts/test-db.sh && npm test` — expected FAIL (modules missing).
- [ ] **Step 5:** Implement `config.js` (reads env with the defaults above), `pool.js`, `migrate.js` (also inserts `BOOTSTRAP_ADMIN_EMAIL` as an approved admin when `users` is empty), `app.js` (helmet with CSP `default-src 'self'`, json body limit 1mb, `/healthz` running `select 1`, static `public/`), `server.js`, helpers.
- [ ] **Step 6:** Run `npm test` — expected PASS (2 tests).
- [ ] **Step 7:** Commit `feat: project skeleton, schema and test harness`.

### Task 2: Secret encryption

**Files:** Create `src/lib/crypto.js`, `test/crypto.test.js`

**Interfaces:**
- Produces: `encrypt(plain: string, key?: Buffer) -> string` returning `v1:<iv b64>:<tag b64>:<ciphertext b64>`; `decrypt(token: string, key?: Buffer) -> string`; key defaults to `Buffer.from(config.SECRET_KEY, 'base64')` and must be 32 bytes (throw `Error('SECRET_KEY must be 32 bytes base64')` otherwise).

- [ ] **Step 1: Failing tests:** `round-trips text` (`decrypt(encrypt('shpat_123')) === 'shpat_123'`); `same input encrypts differently each time` (two outputs differ); `tampered ciphertext throws` (flip one char of the last segment → `assert.throws`); `wrong key length throws` with the message above.
- [ ] **Step 2:** Run `node --test test/crypto.test.js` — FAIL.
- [ ] **Step 3:** Implement with `crypto.createCipheriv('aes-256-gcm', key, iv12)`.
- [ ] **Step 4:** Run — PASS.
- [ ] **Step 5:** Commit `feat: aes-gcm secret encryption`.

### Task 3: Google sign-in, sessions, roles, read-only mode

**Files:** Create `src/auth/routes.js`, `src/auth/middleware.js`, `src/audit.js`, `test/auth.test.js`; Modify `src/app.js`

**Interfaces:**
- Consumes: `deps.google.verifyIdToken(credential: string) -> Promise<{email, name}>` (real impl wraps `OAuth2Client.verifyIdToken` with `GOOGLE_CLIENT_ID`).
- Produces: `POST /auth/google {credential}` → 200 `{needs2fa: true, enrolled: boolean}` and session `{userId, twoFactorOk: false}`; 403 `{error:'not_approved'}` for unknown/unapproved email. `POST /auth/logout` → 204. `GET /auth/me` → `{id, email, name, role, theme, textSize, twoFactorOk}` or 401. Middleware `requireUser` (401 `{error:'auth'}` without session or `twoFactorOk`), `requireRole(...roles)` (403 `{error:'forbidden'}`), `readOnlyGuard` (423 per Global Constraints), `audit(pool, {userId, action, detail})`.
- CSP additions: `script-src 'self' https://accounts.google.com/gsi/client`, `frame-src https://accounts.google.com`, `connect-src 'self' https://accounts.google.com`.

- [ ] **Step 1: Failing tests:** `approved email gets a pending-2fa session`; `unapproved email gets 403 not_approved`; `email match is case-insensitive`; `api routes return 401 before 2fa` (`GET /api/tickets` after sign-in only → 401); `observer cannot write` (session helper `loginAs(app, role)` that sets `twoFactorOk` through a test-only route mounted when `env.NODE_ENV==='test'`; observer `PATCH /api/tickets/1` → 403); `read-only mode blocks writes but not reads` (env `SERVICE_READ_ONLY=true`: `PATCH` → 423 `read_only`, `GET /auth/me` → 200); `sign-in is audited` (row in `audit_log` with action `login`).
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement routes, middleware and the session store (connect-pg-simple, cookie `httpOnly`, `sameSite:'lax'`, `secure` when `PUBLIC_URL` is https, 12-hour max age). Mount `/api` behind `readOnlyGuard`, `requireUser`, and `requireRole('admin','agent')` for non-GET.
- [ ] **Step 4:** Run — PASS.
- [ ] **Step 5:** Commit `feat: google sign-in, roles and read-only mode`.

### Task 4: Authenticator-app 2FA

**Files:** Create `src/auth/totp.js`, `test/totp.test.js`; Modify `src/auth/routes.js`

**Interfaces:**
- Produces: `POST /auth/2fa/setup` (signed in, not yet enabled) → `{otpauthUrl, qrDataUrl}`, secret stored encrypted as pending; 409 if already enabled. `POST /auth/2fa/verify {code}` → 200 `{ok:true}`, sets `totp_enabled=true` (first time) and `session.twoFactorOk=true`; 401 `{error:'bad_code'}`; after 5 failures in the session → 429 `{error:'locked'}` for 10 minutes (using `deps.now`). Issuer label = branding company name.

- [ ] **Step 1: Failing tests:** `setup returns otpauth url with issuer`; `valid code enables 2fa and unlocks api` (generate with `otplib.authenticator.generate(secret)` read back by decrypting the stored secret); `wrong code rejected`; `sixth attempt is locked`; `setup refused once enabled` (409).
- [ ] **Step 2:** Run — FAIL. **Step 3:** Implement with `otplib` (`window: 1`) and `qrcode.toDataURL`. **Step 4:** Run — PASS. **Step 5:** Commit `feat: totp two-factor`.

### Task 5: Settings — branding, display preferences, users

**Files:** Create `src/settings/routes.js`, `test/settings.test.js`; Modify `src/app.js`

**Interfaces:**
- Produces: `GET /api/branding` (public) → `{companyName, accent, hasLogo, hasBackground}`; `GET /api/branding/logo|background` (public) → image bytes with stored content type, 404 if none; `PUT /api/branding` (admin, multipart via multer memory storage) fields `companyName` (trimmed, 1–80), `accent` (`/^#[0-9a-fA-F]{6}$/`), files `logo` (≤2 MB) and `background` (≤5 MB), types `image/png|jpeg|webp` only → 400 `{error:'invalid', field}` otherwise; `PUT /api/me/prefs {theme, textSize}` (any signed-in role, including observer) → `{theme, textSize}`; `GET/POST/PATCH /api/users` (admin) with `{email, name, role, approved}`; PATCH refusing to demote or unapprove the last approved admin → 409 `{error:'last_admin'}`.

- [ ] **Step 1: Failing tests:** `public branding has defaults` (`companyName:'Support Desk'`); `admin renames company`; `name over 80 chars rejected`; `svg logo rejected` (field `logo`); `uploaded background served with its type`; `agent cannot change branding` (403); `observer can save own theme coffee and text large`; `invalid theme rejected`; `cannot remove last admin`.
- [ ] **Step 2:** Run — FAIL. **Step 3:** Implement. **Step 4:** Run — PASS. **Step 5:** Commit `feat: branding, display prefs, user admin`.

### Task 6: Shopify stores and customer lookup

**Files:** Create `src/integrations/shopify.js`, `src/integrations/stores.js`, `test/shopify.test.js`

**Interfaces:**
- Consumes: `encrypt/decrypt` (Task 2); `deps.shopifyFetch` (defaults to global `fetch`).
- Produces:
  - `shopifyQuery(store: {shop_domain, shopify_token_enc}, query: string, variables: object, fetchImpl) -> Promise<object>` — POST `https://{domain}/admin/api/2026-10/graphql.json` with header `X-Shopify-Access-Token`; throws `ShopifyError(code)` with code `auth` (401/403), `rate_limited` (429 or `THROTTLED`), `unavailable` (5xx/network), `graphql` (errors array).
  - `findCustomerOrders(stores, email, fetchImpl) -> Promise<Array<{storeId, storeName, ok: boolean, error?: string, customer?: {name, email, numberOfOrders, amountSpent:{amount,currency}}, orders: Array<{name, createdAt, financialStatus, fulfillmentStatus, total:{amount,currency}, tracking: Array<{number,url}>, deliveredAt: string|null, refunds: Array<{amount, createdAt}>, tags: string[], note: string|null}>}>>` — queries all stores in parallel (`Promise.allSettled`), last 10 orders each, newest first.
  - Routes (admin): `GET/POST/PATCH/DELETE /api/stores` with `{name, shopDomain, shopifyToken, signature}`; `shopDomain` must match `/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/`; token write-only (responses carry `hasToken: true`). `POST /api/stores/:id/test` → `{ok:true, shopName}` | `{ok:false, error}`. Any role: `GET /api/customers/orders?email=` → the array above.
- [ ] **Step 1: Failing tests** (stub `fetchImpl` returning canned GraphQL JSON): `parses orders with tracking and delivery date`; `one store failing does not hide others` (store A 401, store B OK → A `{ok:false,error:'auth'}`, B has orders) — Review Focus 3; `throttled maps to rate_limited`; `token never returned by GET /api/stores`; `bad domain rejected`; `no customer returns ok with empty orders`.
- [ ] **Step 2:** Run — FAIL. **Step 3:** Implement. GraphQL: `customers(first:1, query:"email:<escaped>")` with `orders(first:10, sortKey:CREATED_AT, reverse:true)` selecting `name createdAt displayFinancialStatus displayFulfillmentStatus totalPriceSet{shopMoney{amount currencyCode}} fulfillments{trackingInfo{number url} deliveredAt} refunds{createdAt totalRefundedSet{shopMoney{amount}}} tags note`. **Step 4:** Run — PASS. **Step 5:** Commit `feat: shopify stores and order lookup`.

### Task 7: Inboxes and mail ingestion

**Files:** Create `src/mail/ingest.js`, `src/mail/gmail.js`, `src/mail/imap.js`, `src/mail/poller.js`, `src/integrations/inboxes.js`, `test/ingest.test.js`, `test/inboxes.test.js`

**Interfaces:**
- Produces:
  - `ingestMessage(pool, m: {clientId, storeId, direction:'in'|'out', providerThreadId?, providerMessageId?, rfcMessageId, inReplyTo?, references?: string[], from:{email,name}, to: string, subject, text?, html?, date: Date}) -> Promise<{ticketId: number|null, created: boolean, duplicate: boolean}>`. Rules: duplicate `rfcMessageId` → `{duplicate:true}` with no change; thread match by `providerThreadId` within the store, else `inReplyTo`/`references` against `messages.rfc_message_id`; no match + inbound → new email ticket (customer upserted by email); no match + outbound → `{ticketId:null}` ignored; inbound on a `pending`/`closed` ticket → status `open`; body = `text` or `htmlToText(html)`, script/style removed, capped at 100 000 chars with suffix `\n[message truncated]`; updates `last_message_at`.
  - `fetchGmail(inbox, {getAccessToken, fetchImpl}) -> Promise<{messages: NormalizedMessage[], cursor: string}>` — first run: `messages.list q=in:inbox newer_than:7d`; later: `history.list startHistoryId=cursor historyTypes=messageAdded`; each message fetched `format=raw` and parsed with mailparser; direction `out` when `labelIds` has `SENT`.
  - `fetchImap(inbox, {connect}) -> Promise<{messages, cursor}>` — imapflow, INBOX, `uid > cursor` (first run: since 7 days), cursor = highest UID.
  - `syncAllInboxes(deps) -> Promise<Array<{inboxId, ok, count, error?}>>` — each inbox independently; errors saved to `inboxes.last_error`, others continue; poller runs it every 60 s (not in tests).
  - Routes (admin): `GET /api/inboxes`; `GET /auth/google-mail/start?storeId=` → redirect to Google consent (scope `https://www.googleapis.com/auth/gmail.modify`, `access_type=offline`, `prompt=consent`, state = signed storeId); `GET /auth/google-mail/callback` saves encrypted refresh token and address; `POST /api/inboxes/imap {storeId, address, imapHost, imapPort, smtpHost, smtpPort, username, password}` tests login through `deps.mail.testImap` before saving (400 `{error:'login_failed'}`); `DELETE /api/inboxes/:id`.
- [ ] **Step 1: Failing tests** for `ingestMessage`: `new inbound creates ticket and customer`; `same message twice is a duplicate` (Review Focus 1: one message row, one ticket); `reply by In-Reply-To joins the ticket`; `customer reply reopens closed ticket` (Review Focus 2); `outbound without thread is ignored`; `html-only email stored as plain text without script content` (Review Focus 5: `<script>alert(1)</script><p>Hi</p>` → body `Hi`); `huge body is capped with marker`. For inboxes: `imap inbox saved only after login test`; `password never returned`; `one failing inbox does not stop others in syncAllInboxes`.
- [ ] **Step 2:** Run — FAIL. **Step 3:** Implement. **Step 4:** Run — PASS. **Step 5:** Commit `feat: inbox connections and mail ingestion`.

### Task 8: Sending replies (draft or live)

**Files:** Create `src/mail/send.js`, `test/send.test.js`

**Interfaces:**
- Consumes: Task 7 inbox records; `deps.mail.gmailSend(inbox, rawMime, {threadId, asDraft})`, `deps.mail.smtpSend(inbox, mailOptions)`, `deps.mail.imapAppendDraft(inbox, rawMime)`.
- Produces: `sendReply(deps, {ticketId, userId, body, close?: boolean}) -> Promise<{messageId: number, mode: 'sent'|'draft'}>` — empty body → `Error('empty')` (route 400); appends `\n\n` + store signature when set; `Subject: Re: <subject>` (no double `Re:`); `In-Reply-To` / `References` = latest inbound message's `rfc_message_id`; From = inbox address; To = customer email; mode from `SEND_MODE`; stores an outbound message row (`mode` column) and sets status `closed` when `close`, else `pending`. Route `POST /api/tickets/:id/reply {body, close}`.
- [ ] **Step 1: Failing tests:** `draft mode never calls send` (`gmailSend` called with `asDraft:true`); `live mode sends on gmail with thread id`; `imap inbox sends via smtp in live mode and appends draft in draft mode`; `reply headers thread to last inbound`; `signature appended`; `close flag closes ticket`; `empty body is 400`.
- [ ] **Step 2:** Run — FAIL. **Step 3:** Implement MIME building with nodemailer's `MailComposer`. **Step 4:** Run — PASS. **Step 5:** Commit `feat: replies with draft/live send mode`.

### Task 9: Tickets API — queue, detail, edits, notes, manual logs, CSV

**Files:** Create `src/tickets/repo.js`, `src/tickets/routes.js`, `src/tickets/csv.js`, `test/tickets.test.js`

**Interfaces:**
- Produces: `GET /api/tickets?view=open|mine|unassigned|pending|closed|all&storeId=&channel=&tag=&priority=&q=&page=` → `{tickets: [{id, storeId, storeName, channel, customer:{name,email}, subject, snippet, status, priority, assignee:{id,name}|null, tags, lastMessageAt}], total}` (50 per page, newest activity first; `q` matches subject, customer name/email, message bodies, case-insensitive); `GET /api/tickets/counts` → `{open, mine, unassigned, pending, closed, all}`; `GET /api/tickets/:id` → `{ticket, messages, notes}`; `PATCH /api/tickets/:id {status, priority, assigneeId, tags}` (tags trimmed, `#` stripped, deduped, max 20); `POST /api/tickets/:id/notes {body}`; `POST /api/tickets {channel:'call'|'chat'|'sms', storeId, customerName, contact, subject, text, direction:'in'|'out'}` for hand-logged conversations; `GET /api/tickets/export.csv` (same filters, all pages) columns `Ticket,Store,Channel,Status,Priority,Assignee,Tags,Customer,Email,Subject,Last activity`, every field quoted with `"` doubled.
- [ ] **Step 1: Failing tests:** `views filter correctly` (seed 1 open mine, 1 open unassigned, 1 closed → counts `{open:2, mine:1, unassigned:1, closed:1, ...}`); `search finds text inside message body`; `store filter`; `tags normalized`; `note added with author`; `manual sms ticket created with first message`; `csv quotes commas and quotes`; `tickets from another client_id never returned`.
- [ ] **Step 2:** Run — FAIL. **Step 3:** Implement. **Step 4:** Run — PASS. **Step 5:** Commit `feat: ticket queue, detail, notes and csv`.

### Task 10: Macros

**Files:** Create `src/macros.js`, `test/macros.test.js`

**Interfaces:**
- Produces: `renderMacro(body: string, {customerName?: string, agentName?: string}) -> string` — `{{first_name}}` = first word of customer name, or `there`; `{{agent}}` = agent name, or `Support Team`; whitespace inside braces allowed. Routes: `GET /api/macros?storeId=` (macros for that store plus all-store macros), `POST/PATCH/DELETE /api/macros` (admin) `{name, body, storeId|null}`; `POST /api/macros/:id/render {ticketId}` → `{text}`.
- [ ] **Step 1: Failing tests:** `fills first name and agent`; `missing name falls back to there`; `{{ first_name }} with spaces works`; `store-specific macros listed with global ones`; `agent cannot create macro` (403).
- [ ] **Step 2–5:** Run FAIL → implement → PASS → commit `feat: macros with placeholders`.

### Task 11: Store policies and Reply Desk guidance and drafts

**Files:** Create `src/replydesk/facts.js`, `src/replydesk/ai.js`, `src/replydesk/routes.js`, `test/replydesk.test.js`

**Interfaces:**
- Consumes: `findCustomerOrders` (Task 6); `deps.ai.complete({system, prompt, json: boolean}) -> Promise<string>` (real impl: `@anthropic-ai/sdk` with `ANTHROPIC_MODEL`).
- Produces:
  - `GET /api/stores/:id/policies` → `{sections:[{section, body}]}`; `PUT` (admin) same shape; default section names offered by the UI: `Refunds`, `Shipping`, `Subscriptions`, `Exchanges`.
  - `orderFacts(results, storeId, now: Date) -> {found: false} | {found: true, storeName, orderName, orderedAt, deliveredAt|null, daysSinceDelivery|null, daysSinceOrder, total, currency, financialStatus, fulfillmentStatus, refunded: boolean}` — newest order in the ticket's store, else newest anywhere; whole days computed from `now`.
  - `getGuidance(ai, {storeName, policies, facts, customerMessage}) -> Promise<{policySection: string|null, applies: string, recommendedAction: string, confidence: 'high'|'medium'|'low'}>` — if `policies` empty, returns `{policySection:null, applies:'No policies saved for this store yet.', recommendedAction:'Ask an admin to add this store\'s policies.', confidence:'low'}` without calling AI; prompt gives the AI the facts as a fixed block and instructs it to use only those facts; when `facts.found === false` the block reads `No Shopify order found for this customer.`; invalid JSON from AI → one retry, then `{confidence:'low', applies:'Could not evaluate this message.'...}`.
  - `getDraft(ai, {storeName, policies, facts, guidance, customerMessage, customerFirstName, agentName}) -> Promise<string>` plain text.
  - `POST /api/tickets/:id/guidance` → `{facts, guidance}` (facts straight from `orderFacts`, never from AI), saving a `policy_checks` row `kind:'guidance'`; `POST /api/tickets/:id/draft` → `{text}`.
- [ ] **Step 1: Failing tests** (stub `ai.complete`): `days since delivery computed from shopify` (delivered `2026-11-01`, now `2026-12-05` → 34); `falls back to newest order in any store`; `no order gives found false and prompt says no order` (Review Focus 4: captured prompt contains `No Shopify order found` and no date string); `no policies skips ai`; `facts in response equal orderFacts output even if ai returns other dates`; `bad ai json retried once then low confidence`; `guidance saved to policy_checks`; `agent cannot edit policies`.
- [ ] **Step 2–5:** Run FAIL → implement → PASS → commit `feat: per-store policies and reply desk guidance`.

### Task 12: Front end

**Files:** Create `public/index.html`, `public/login.html`, `public/css/app.css`, `public/js/api.js`, `public/js/dom.js`, `public/js/prefs.js`, `public/js/login.js`, `public/js/app.js`, `public/js/views/queue.js`, `public/js/views/ticket.js`, `public/js/views/settings.js`, `public/js/views/integrations.js`, `test/ui.test.js`, `test/e2e/smoke.spec.js`

**Interfaces:**
- Consumes: every route above.
- Produces: `dom.js` exports `h(tag, attrs, ...children)` (text children via `textContent`, never `innerHTML`); `prefs.js` exports `applyPrefs({theme, textSize})` setting `data-theme` and `data-text` on `<html>`; `applyBranding({companyName, accent, hasLogo, hasBackground})` sets title, header name, `--accent`, logo `src=/api/branding/logo`, background via a class that uses `/api/branding/background`.
- Screens: Login (branding background, company name, Google button, then 6-digit code or QR enrolment); Queue (sidebar views with counts, store and channel filters, search, ticket rows); Ticket (timeline of messages and notes, composer with Reply / Internal note / Log message tabs, macro picker, Draft with AI, Send (label "Save draft" when `SEND_MODE=draft`), right panel with status/priority/assignee/tags, Reply Desk panel showing facts and guidance, Shopify orders per store with per-store error lines); Settings (company name, logo, background, accent; users and roles; macros; store policies; my theme Light/Dark/Coffee and text Small/Normal/Large); Integrations (stores with Test button, inbox per store: Connect Google or IMAP/SMTP form, status and last error).
- Themes in `app.css`: `:root[data-text=small]{font-size:14px}`, `normal` 16px, `large` 18px; `[data-theme=light]` bg `#FFFFFF` ink `#10223A`; `[data-theme=dark]` bg `#0B1726` ink `#E6EEF7`; `[data-theme=coffee]` bg `#F5EEE6` panel `#EADCCB` ink `#3B2A20`; accent from branding.
- [ ] **Step 1: Failing tests** in `test/ui.test.js` (run the browser modules in Node via a minimal DOM from `linkedom` dev dependency): `h() renders hostile text as text` (`<img onerror>` string appears as text node, no element); `applyPrefs sets data attributes`; `index.html has no inline script or style` (regex over file). `test/e2e/smoke.spec.js` (Playwright, test-login route, seeded DB): sign in, open a ticket, see Shopify panel from stubbed data, switch theme to Coffee, text Large, reload and see both kept.
- [ ] **Step 2:** Run — FAIL. **Step 3:** Implement. **Step 4:** Run `npm test` and `npx playwright test` — PASS. **Step 5:** Commit `feat: web front end`.

### Task 13: Deploy to Railway

**Files:** Create `railway.json`, `README.md`

**Interfaces:**
- Consumes: everything. Produces: `railway.json` with `deploy.startCommand: "npm start"`, `healthcheckPath: "/healthz"`, restart on failure; README listing env vars (from `.env.example`), Google Cloud setup (Internal OAuth consent screen in Purenyx's Workspace, scopes `openid email profile` for sign-in and `gmail.modify` for inboxes, redirect `PUBLIC_URL/auth/google-mail/callback`), Shopify custom-app scopes (`read_customers`, `read_orders`, `read_fulfillments`, `read_shopify_payments_disputes`), and the Dec 18 test setup (each store forwards a copy of support mail to a test inbox, `SEND_MODE=draft`).
- [ ] **Step 1:** Run `npm test` — all PASS.
- [ ] **Step 2:** `PORT=3000 DATABASE_URL=postgres://localhost:55432/sd_test npm start` then `curl -s localhost:3000/healthz` — expected `{"ok":true,"db":true}`.
- [ ] **Step 3:** Commit `chore: railway config and setup guide`. Deployment itself happens when Vhong connects his Railway account and the Purenyx accounts exist (open question 1).
