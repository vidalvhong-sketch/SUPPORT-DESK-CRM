# Live chat bubble (short design, approved 2026-12-08: "yes" to option 1)

**Why:** customers chat on the Shopify stores and agents answer from the CRM, without Telnyx or another app.

**What it does**
- One line of code per store (pasted into the Shopify theme) shows a chat bubble.
- Customer types name, email (optional while someone is online, required when nobody is) and a message → a **Chat** ticket appears in the CRM queue for that store, with the usual live update and notification.
- Agents answer with **Reply via → Chat** ("Send chat"); the customer sees it in the bubble within a few seconds. Customer follow-ups land in the same ticket and reopen it.
- Header shows "We're online" when at least one agent is Online in the CRM; otherwise "Leave a message, we reply by email". Agents can then answer by Email on the same ticket.
- Returning visitors on the same browser continue their conversation.

**My calls**
- Admin turns chat on per store in **Integrations** (off by default), sets a greeting, copies the snippet. Bubble colour = company accent colour.
- Separate random chat key per store (public), rotatable; nothing about other stores or tickets is reachable with it.
- Visitor token (random, stored hashed) identifies the conversation; widget polls every 4 seconds while open (no websockets needed).
- Only the customer's messages and agents' chat replies are shown in the bubble; internal notes, emails and agent names other than first name are not.
- Limits: 2,000 characters per message, 20 messages per visitor per 5 minutes, honeypot field against bots.
- No attachments or typing indicator in this first version.

**Approaches:** polling widget + public JSON endpoints (chosen: simple, works behind any host) vs websockets (lower delay, more moving parts on Railway) vs a third-party widget (Tawk.to: chats stay in another app).
