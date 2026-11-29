# Support Desk CRM

A helpdesk for multi-store Shopify brands: every store's support inbox becomes one shared ticket queue, with the customer's Shopify orders beside each ticket and a Reply Desk that checks messages and AI drafts against each store's policies.

Phase 1 (this branch): Google sign-in + authenticator 2FA, roles (Admin, Agent, Observer), branding (company name, logo, background, accent), per-agent themes (Light, Dark, Coffee) and text sizes, Shopify stores, email inboxes (Google or any IMAP/SMTP provider such as Zoho), ticket queue, notes, macros, store policies, Reply Desk guidance and AI drafts, CSV export.

## Deploy on Railway (Vhong's account)

1. Create a project, add a **PostgreSQL** service, then add this repo as a service.
2. Set the variables below on the app service. `DATABASE_URL` can reference the Postgres service (`${{Postgres.DATABASE_URL}}`).
3. Deploy. `npm start` runs database migrations, then starts the server. Railway checks `/healthz`.
4. Turn on Postgres backups in Railway (daily). The weekly copy to the client's Google Drive comes in Phase 3.

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` (required: test-only routes exist when this is `test`) |
| `DATABASE_URL` | Railway Postgres URL |
| `SECRET_KEY` | 32 random bytes, base64 (`openssl rand -base64 32`). Encrypts Shopify tokens, mail passwords and 2FA secrets. Never change it after go-live, or stored connections must be re-entered. |
| `SESSION_SECRET` | Long random string |
| `PUBLIC_URL` | The app's https address, e.g. `https://desk.example.com` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | From the client's Google Cloud project (below) |
| `ANTHROPIC_API_KEY` | From the client's Anthropic account |
| `ANTHROPIC_MODEL` | `claude-sonnet-5-5` |
| `INBOUND_DOMAIN` | Domain (or subdomain) that receives forwarded store email, e.g. `desk.youragency.com`. Leave unset until it is set up. |
| `INBOUND_SECRET` | Long random string shared with the Cloudflare Email Worker. |
| `BOOTSTRAP_ADMIN_EMAIL` | First admin's Google email (only used while there are no users) |
| `SEND_MODE` | `draft` for the test period (replies become drafts in the store inbox), `live` at go-live |
| `SERVICE_READ_ONLY` | `false`; set `true` to pause the workspace (read-only, nothing deleted) |
| `DISABLE_POLLER` | leave unset; `true` stops the 60-second mail sync |

## Google Cloud (inside the client's Google Workspace)

1. Create a project in the client's Workspace organisation.
2. OAuth consent screen: **Internal** (avoids Google's review and the 7-day token expiry that unverified external apps get).
3. Enable the **Gmail API**.
4. Create an OAuth client (Web application):
   - Authorised JavaScript origin: `PUBLIC_URL`
   - Authorised redirect URI: `PUBLIC_URL/auth/google-mail/callback`
5. Scopes used: `openid email profile` (sign-in) and `https://www.googleapis.com/auth/gmail.modify` (read inbox, send, save drafts).

Agents may sign in with personal Gmail addresses; sign-in only checks identity. An Internal consent screen only allows accounts inside that Workspace to sign in, so if agents use personal Gmail, set the consent screen to **External** with only the `openid email profile` scopes for sign-in (no review needed for those), and connect store inboxes through IMAP with an app password instead, or keep a separate Internal project for Gmail inbox access.

## Shopify (each store)

Since January 1, 2026 Shopify no longer lets store owners create admin custom apps with a static `shpat_` token. Instead:

1. The store owner opens Settings → Apps → Develop apps → **Build apps using Dev Dashboard** and creates one app (one app can be installed on every store in the same Shopify organization).
2. Admin API scopes: `read_customers`, `read_orders`, `read_fulfillments`, `read_shopify_payments_disputes`. Release the version and install the app on each store.
3. On the Integrations page, for each store: **Connect Shopify** → the `.myshopify.com` address, the app's Client ID and Client secret.

The desk exchanges the ID and secret for a 24-hour token (client credentials grant) and renews it automatically. This only works when the app and the stores belong to the same Shopify organization, so the app must be created by the store owner, not by us. Stores can be added without Shopify and connected later. Stores that already have an old admin-created app token still work (API field `shopifyToken`).

**Gmail inboxes:** use **Gmail app password / Zoho / other (IMAP)** with `imap.gmail.com` (993) and `smtp.gmail.com` (465) and a Google app password. The Google-mail button needs Google's restricted-scope review before it works long term (unreviewed apps lose access every 7 days).

## Email inboxes

- **Google:** Integrations → store → *Connect Google mail*.
- **Zoho, Outlook (for now) and others:** *Use Zoho / other (IMAP)*, with an app password. Zoho: `imap.zoho.com:993`, `smtp.zoho.com:465`.

## Dec 18 test link

Have each store forward a copy of its support mail to a test inbox, connect the test inboxes, and keep `SEND_MODE=draft`. Gorgias keeps answering customers; agents practise in the CRM without anyone receiving a second reply.

## Development

```bash
npm install
bash scripts/test-db.sh   # local PostgreSQL 16 on port 55432
npm test                  # API and unit tests
npm run e2e               # browser smoke test (uses system Chrome)
```


## Email forwarding (recommended way to connect store inboxes)

Each store gets its own address, `<store-key>@INBOUND_DOMAIN`, shown with a Copy button on the Integrations page. The store's support mailbox auto-forwards to it and every email becomes a ticket within seconds. Nothing is polled and no store mailbox password is needed for receiving.

One-time setup (free, Cloudflare):

1. Add your domain to Cloudflare (free plan) and switch the domain's nameservers to Cloudflare's at your registrar.
2. Cloudflare → the domain → **Email → Email Routing** → enable it (Cloudflare adds the MX/TXT records).
3. **Workers & Pages → Create → Worker**, paste `cloudflare/email-worker.js`, deploy. In the Worker's **Settings → Variables** add `DESK_URL` = `https://<your-desk>/inbound/email` and `INBOUND_SECRET` (encrypted).
4. Email Routing → **Routing rules → Catch-all address** → action **Send to a Worker** → pick the worker.
5. Railway: set `INBOUND_DOMAIN` (the domain from step 1) and the same `INBOUND_SECRET`, then redeploy.
6. For each store: copy the forwarding address into the store mailbox's auto-forward setting. Gmail sends a confirmation code first; it arrives in the desk as a ticket.

Replies: on each store, **Set up replies** with the store mailbox's SMTP login (Gmail: `smtp.gmail.com`, 465, app password). Replies then go out from the store's own address. Without it, replies are kept in the desk only. Unknown addresses are rejected (the sender gets a bounce); emails that arrive but cannot be imported are listed in `failed_messages`.
