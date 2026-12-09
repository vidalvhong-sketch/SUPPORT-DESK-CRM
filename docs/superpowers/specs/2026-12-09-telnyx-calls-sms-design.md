# Calls and SMS through Telnyx (design, 2026-12-09)

**Why:** customers call and text the stores; agents answer from the CRM. Telnyx account (Tyler's, US) is pending, so the CRM side is built first against Telnyx's documented formats and switched on later.

**Agreed earlier with Vhong:** calls ring in the browser for agents who are Online; every call and text opens a ticket; replies by SMS from the ticket; voicemail on the ticket. Telnyx over Twilio for a US account (price).

## Part 1: SMS (this PR)
- Admin sets each store's Telnyx number (E.164) in Integrations.
- `POST /telnyx/webhook` (public): verifies `telnyx-signature-ed25519` over `{timestamp}|{raw body}` with `TELNYX_PUBLIC_KEY`, rejects older than 5 min. `message.received`: store by `to[0].phone_number`, customer by `from.phone_number`; appends to the customer's latest not-closed SMS ticket for that store (reopens), else creates one. MMS media URLs are kept as links in the message.
- Reply via → Text (SMS) on a ticket whose customer has a phone and whose store has a number, with `TELNYX_API_KEY` set: **Send text** → `POST /v2/messages {from, to, text}`; stored as an outgoing SMS message (mode sent). Otherwise the existing "Log text" stays.
- Env: `TELNYX_API_KEY`, `TELNYX_PUBLIC_KEY`, optional `TELNYX_MESSAGING_PROFILE_ID`.

## Part 2: calls (next PR)
Call Control app webhooks to `/telnyx/webhook`; inbound `call.initiated` → ticket, answer, dial every Online agent's WebRTC credential (`sip:gencred…@sip.telnyx.com`, `link_to` + `bridge_on_answer` + `prevent_double_bridge`), first to answer wins; nobody → voicemail recording on the ticket. Agents' browsers log in with a per-agent telephony credential token (`/v2/telephony_credentials/{id}/token`). Outbound "Call customer" from the ticket.

**My calls:** customers are matched by phone in the existing `+digits@phone.local` form so earlier logged call/SMS tickets line up; US numbers normalised to +1XXXXXXXXXX. STOP/HELP handling is left to Telnyx's built-in opt-out (Telnyx stops sending to opted-out numbers).
