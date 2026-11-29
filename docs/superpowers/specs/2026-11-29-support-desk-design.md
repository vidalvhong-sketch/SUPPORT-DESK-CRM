# Support Desk CRM — Design v1 (Purenyx)

Source of truth: https://claude.ai/artifact/XEQXXhz5dFxgwPqAQbZDYF (approved by Vhong, 2026-11-29). This file is the repo copy executors read with the plan.

## Intent
Hosted helpdesk CRM for Purenyx first, replacing Gorgias across its 10 Shopify stores, later opened to other clients as a product. Test link Dec 18, 2026; go-live Jan 25, 2027.

## Goals
- One shared queue for all 10 stores: email, phone, logged chats/texts, Shopify order data beside each ticket.
- Reply Desk built in: AI checks every customer message against that store's policies before the agent replies, and checks the agent's reply before it is sent.
- Tyler's guardrails as dashboards: dispute rate (Chargeblast) and CS operations (analytics, CSAT).
- Admins connect stores, inboxes and apps on an Integrations page, no code changes.
- Admins set company name, logo, background picture, accent colour; each agent picks theme (Light, Dark, Coffee) and text size (Small, Normal, Large).
- Hosted on Vhong's Railway account (app + database). Purenyx owns its email, Shopify, Twilio, AI and Chargeblast accounts and gets a weekly data copy in its own Google Drive.

## Non-goals (v1)
Opening to other clients (but every table carries a client ID); refunds/cancellations from the CRM (Shopify read-only); website chat widget; published Shopify app.

## Anti-goals
- An agent sends a policy-breaking reply without warning.
- A customer email is lost or answered twice (Gorgias + CRM) during switch-over.
- Tyler cannot see dispute rate or CSAT without asking.
- Changing theme or company name needs a developer.

## Features (all phases)
- Integrations (admins): Shopify per store via custom-app access token (read-only: customers, orders, fulfillments, Shopify Payments disputes) with Test button; one email inbox per store — Google (Sign in with Google / Gmail API), Outlook (Microsoft sign-in, phase 2), Zoho and others via IMAP/SMTP; Twilio (phase 2); Chargeblast alert address (phase 3); outgoing webhooks + Slack (phase 2). All keys stored encrypted.
- Branding: company name, logo, background picture (login page + header band), accent colour; per-agent theme + text size.
- Tickets: one queue, filter by store/channel/status/assignee/tag/priority, search, CSV export; email threads → tickets, replies from the store's inbox in the same thread with store signature and macros; status, priority, assignee, tags, internal notes; macros with {{first_name}} and {{agent}}; collision detection (phase 2).
- Shopify sidebar: customer profile and orders across all 10 stores (items, payment/delivery status, tracking, refunds, notes, tags).
- Reply Desk: per-store policies (refunds, shipping, subscriptions, exchanges + custom sections). Before replying: panel shows applicable policy, facts used, recommended action; Draft button. Before sending (phase 2): QA check, send-anyway requires a reason (logged). Dates and amounts always from Shopify, never the AI. Every check saved.
- Guardrails (phase 3): dispute rate per store, CS analytics, CSAT 1–5 email, weekly summary.
- Roles: Admin, Agent, Observer (read-only). Sign in with Google (personal Gmail allowed) + required authenticator (TOTP) code; only admin-approved emails. Audit log.
- Billing continuity: if unpaid, the CRM switches to read-only (everything viewable, no new replies); data never deleted.

## Phases
1. Core desk (Dec 1–18): login + 2FA + roles; settings (branding, themes, text size); integrations for Shopify and email (Google, IMAP/SMTP); queue, email tickets, Shopify sidebar, notes, macros; per-store policies with before-reply panel and AI drafts. Test link Dec 18 reads a copy of support emails; Gorgias keeps handling real replies.
2. Phone and checks (Dec 21–Jan 8): Twilio, before-send QA, collision detection, Outlook, webhooks + Slack.
3. Guardrails (Jan 11–15): Chargeblast, dispute dashboard, CS analytics, CSAT, weekly summary, Observer role.

## Decisions
Vhong: Railway on his account, from scratch, Purenyx first; Twilio; Shopify read-only; personal Gmail + 2FA; Observer for Chargeblast; per-store policies with both checks; branding + themes; Integrations page incl. Zoho; $150/mo flat for 10 stores.
Claude's calls: Node.js + Express + PostgreSQL; themes per agent, branding per company; webhooks + Zapier instead of many native apps; Shopify custom-app keys; Zoho/others via IMAP/SMTP; client_id on every table; send-anyway needs a logged reason; chats/texts logged by hand in v1.

## Open questions (unanswered at plan time)
1. Account access timing (Railway, Google Cloud, Twilio, Anthropic). 2. Gorgias history import scope. 3. Website chat use. 4. Who writes each store's policies. 5. Are all 10 inboxes on Google.
