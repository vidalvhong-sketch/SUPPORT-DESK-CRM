import { h, mount } from '../dom.js';
import { S, T, isEcom } from '../state.js';

const isEcomHelp = () => isEcom();

// Help Center: the agent guide built into the desk. Sections are shown by access level; a search box filters them.
const b = (t) => h('b', {}, t);
const p = (...k) => h('p', {}, ...k);
const ol = (...items) => h('ol', {}, items.map((i) => h('li', {}, ...[].concat(i))));
const ul = (...items) => h('ul', {}, items.map((i) => h('li', {}, ...[].concat(i))));
const table = (head, rows) => h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, head.map((c) => h('th', {}, c)))),
  h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, i) => h('td', {}, i === 0 ? b(c) : c))))));

const ALL = ['admin', 'agent', 'chargeback', 'observer', 'manager'];
const TEAM = ['admin', 'agent'];
const ADMIN = ['admin'];
const VIEWERS = ['admin', 'observer', 'manager'];
const DECIDERS = ['admin', 'manager'];

// Quick guide rows: [I want to…, where, how, who can]. The Help Center shows only the rows for the reader's role.
const HOWTO = [
  ['Change my theme or text size', 'Settings → My display', 'pick Light, Dark or Coffee and Small, Normal or Large; it saves straight away', ALL],
  ['Turn desktop notifications on or off', 'Settings → My display', 'Turn on desktop notifications, then Allow in the browser', ALL],
  ['Set my status (Break, Meeting…)', 'top right, next to my name', 'pick Online, Break, Meeting, Unavailable or Back office', ['admin', 'agent', 'chargeback']],
  ['Find a ticket by its number', 'search box above the ticket list', 'type 1042 or #1042', ALL],
  ['Copy a ticket number', 'the #number at the top of the open ticket', 'click it: "#1042 copied", then paste it in chat or an email', ALL],
  ['Reply by email, log a call/chat/text, or add a note', 'Reply via button above the reply box', 'pick where it goes, write, then Send or Send & Close', TEAM],
  ['Forward a ticket to the warehouse or a supplier', 'Reply via → Forward', 'type their email and an optional note, then Forward', TEAM],
  ['Close or reopen a ticket', 'Send & Close, or Ticket panel → Status', 'Closed when done; Open to reopen', TEAM],
  ['Assign a ticket', 'Ticket panel → Assignee', 'pick yourself or a teammate', TEAM],
  ['Change priority', 'Ticket panel → Priority', 'Low, Normal, High or Urgent', TEAM],
  ['Add or remove tags', 'Ticket panel → Tags', 'words separated by commas, then click outside the box', TEAM],
  ['Move a ticket into a folder (or Spam)', 'Ticket panel → Folder', 'pick the folder; "No folder" takes it out', TEAM],
  ['Write a reply with the Reply Desk', '✨ Reply Desk ↗ under the reply box (or in the left menu)', 'opens a new tab with the conversation filled in; Generate reply, then Put in ticket', TEAM],
  ['Add a store policy', 'Reply Desk → + Add store policy, or Settings → policies', 'section name + exact rule → Save policy', ADMIN],
  ['Add a standing rule for every reply', 'Reply Desk → Saved rules', 'type the rule, pick This store or All stores → Add rule', TEAM],
  ['Answer a website chat', 'the Chat ticket → Reply via → Chat', 'write, then Send chat: the customer sees it in the bubble', TEAM],
  ['Reply to a text message', 'the SMS ticket → Reply via → Text (SMS)', 'write, then Send text: it goes from the store’s number', TEAM],
  ['Answer a phone call', 'the yellow Incoming call bar at the top (status must be Online)', 'Answer opens the call’s ticket; Mute, Hold and Hang up are on the bar', TEAM],
  ['Call a customer back', 'the call/SMS ticket → 📞 Call customer (next to the store name)', 'it rings from the store’s number; the call and its length are noted on the ticket', TEAM],
  ['Set a store’s phone and text number', 'Integrations → the store → Phone & text number', 'type the Telnyx number → Save number', ADMIN],
  ['Put the chat bubble on a store’s website', 'Integrations → the store → Live chat bubble', 'tick, greeting, Save, then paste the code into the Shopify theme', ADMIN],
  ['Log a refund', 'Refunds panel on the ticket', 'amount, type, reason, order → Log refund', TEAM],
  ['Ask a manager before refunding', 'Refunds panel on the ticket', 'fill it in → Ask manager to approve; after approval refund in Shopify → Mark as refunded', TEAM],
  ['Approve or decline a refund request', 'Approvals (left menu)', 'write why (optional to approve, needed to decline) → Approve or Decline', DECIDERS],
  ['Send the client the refund approvals report', 'Approvals → pick the dates and store', 'Download (Excel)', DECIDERS],
  ['Start a new ticket', 'New ticket (above the list)', 'Email sends a new email; Call, Chat or SMS records one', TEAM],
  ['Download tickets as a spreadsheet', 'Download (above the list)', 'pick the dates, then Download', ALL],
  ['Update a chargeback case', 'Chargeback panel on the ticket, or Chargebacks page', 'status, amounts, deadline, notes → Save', ['admin', 'chargeback']],
  ['See reports or download them in Excel', 'Reports (left menu)', 'pick the dates; Download (Excel)', VIEWERS],
  ['See who is online', 'Team (left menu)', 'status and time in status for everyone', VIEWERS],
  ['Add a person or change their access', 'Settings → People', 'email + role → Add person; change the role in their row', ADMIN],
  ['Add or rename a folder', 'Settings → Folders', 'name + colour → Add folder; rename or recolour in its row', ADMIN],
  ['Change company name, logo, background or colour', 'Settings → Company branding', 'change it, then Save branding', ADMIN],
  ['Turn surveys, the AI check or authenticator codes on or off', 'Settings → Company branding', 'tick or untick, then Save branding', ADMIN],
  ['Write or update store policies', 'Settings → policies', 'pick the store, edit the sections, Save policies', ADMIN],
  ['Add or delete macros (saved replies)', 'Settings → Macros', 'name + text → Add macro', ADMIN],
  ['Add a store or inbox, connect its email or Shopify', 'Integrations', 'see "Integrations" below', ADMIN],
  ['Change the address replies are sent from', 'Integrations → the store → Set up replies', 'that mailbox’s email and app password → Test and save', ADMIN],
  ['Switch between test mode and live sending', 'hosting settings (SEND_MODE)', 'ask whoever hosts the desk; see "Hosting settings"', ADMIN],
];

function sections() {
  const store = T().lower;
  return [
    { id: 'sign-in', title: 'First sign-in (5 minutes)', roles: ALL, body: [
      ol(['Bookmark this page: ', h('a', { href: location.origin }, location.host), '.'],
        ['Click ', b('Sign in with Google'), ' and choose the Google account your admin added. If Google says "hasn\'t verified this app", click ', b('Continue'), '.'],
        ['If your admin turned on authenticator codes: install ', b('Google Authenticator'), ' on your phone (free), scan the QR code on screen, then type the 6-digit code. You enter a fresh code each time you sign in.'],
        ['Go to ', b('Settings → My display'), ': choose Light, Dark or Coffee and your text size, then click ', b('Turn on desktop notifications'), ' and allow them.']),
      p('Keep 2-Step Verification on for your Google account, because it protects your desk sign-in. If codes are on: never share your codes or screenshots of the QR code. Five wrong codes lock you out for 10 minutes. If you lose or change your phone, tell your admin straight away to reset your 2FA.'),
    ] },
    { id: 'howto', title: 'How do I change…? (quick guide)', roles: ALL, body: [
      p('Find what you want to change, then go where the middle column says. The sections further down explain each one step by step. This list only shows what your access level can change.'),
      table(['I want to…', 'Where', 'How'], HOWTO.filter((r) => r[3].includes(S.me.role)).map((r) => r.slice(0, 3))),
    ] },
    { id: 'mine', title: 'My own settings', roles: ALL, body: [
      p('Everyone can change these for themselves; it never changes anything for your teammates.'),
      table(['Setting', 'How to change it'], [
        ['Theme (Light, Dark, Coffee)', 'Settings → My display → pick one. It saves straight away.'],
        ['Text size (Small, Normal, Large)', 'Settings → My display → pick one.'],
        ['Desktop notifications', 'Settings → My display → Turn on desktop notifications, then click Allow in the browser. Click again to turn them off. If the browser blocked them, click the padlock next to the web address → Notifications → Allow.'],
        ['My status', 'top right, next to your name: Online, Break, Meeting, Unavailable or Back office. Set it whenever you step away and back to Online when you return.'],
        ['Sign out', 'top right → Sign out. Always sign out on shared computers.'],
        ['My name', 'comes from your Google account the first time you sign in. Ask an admin if it needs changing.'],
        ['Sign-in security', 'turn on 2-Step Verification in your Google account (myaccount.google.com → Security). The desk uses your Google sign-in.'],
      ]),
    ] },
    { id: 'ticket-changes', title: 'Changing a ticket', roles: TEAM, body: [
      p('Open the ticket. Everything below is in the ', b('Ticket'), ' panel on the right, unless it says otherwise. Changes save as soon as you pick something, and your teammates see them straight away.'),
      table(['Change', 'How'], [
        ['Status', 'Open = needs an answer; Pending = you answered and wait for the customer; Closed = done. Sending a reply sets Pending; Send & Close sets Closed; a new customer email sets Open again.'],
        ['Reopen a closed ticket', 'Status → Open. A customer reply reopens it by itself.'],
        ['Priority', 'Low, Normal, High or Urgent. High and Urgent show a badge in the list.'],
        ['Assignee', 'pick yourself before you start working on it; pick another agent to hand it over (add an internal note saying why).'],
        ['Folder', 'pick Escalation, Urgent, Spam or another folder; "No folder" takes it out. Spam hides it from Open and the other lists.'],
        ['Tags', 'type words separated by commas (refund, vip, damaged), then click outside the box. Delete a word to remove that tag.'],
        ['Where the reply goes', 'Reply via button above the reply box: Email, Chat, Text (SMS), Call, Internal note or Forward.'],
        ['Refund given', 'Refunds panel: amount, type, reason, order → Log refund. Remove a wrong entry with × (click twice).'],
      ]),
      p('View-only and chargeback users see these fields greyed out; they can read but not change them.'),
    ] },
    { id: 'around', title: 'Finding your way around', roles: ALL, body: [
      p('The screen has three parts: the menu on the left, the ticket list in the middle, and the open ticket on the right.'),
      p('Every ticket has its own number, like #1042, shown in the list and at the top of the ticket. Click the number at the top of a ticket to copy it. Type the number (with or without #) in the search box to find it; use it when you talk about a ticket with your team or the customer.'),
      p('Colours help you scan: the dot before each name is the status (blue = open, amber = pending, green = closed). Channels have their own colour (email teal, calls violet, chat pink, SMS orange), and each tag keeps the same colour everywhere. Your replies show in a dark bubble, customer messages in white, internal notes in yellow.'),
      table(['Where', 'What it\'s for'], [
        ['Open', 'every ticket waiting for an answer'],
        ['Assigned to me', 'your tickets; start your shift here'],
        ['Unassigned', 'new tickets nobody has taken yet'],
        ['Pending', 'you replied and are waiting for the customer'],
        ['Closed', 'finished; a customer reply reopens it automatically'],
        ['Folders (Escalation, Urgent, Spam…)', 'tickets moved into that folder. To move one, open the ticket and pick a Folder in the Ticket panel; pick "No folder" to take it out. Spam tickets disappear from Open and the other lists and show only in Spam. The number is how many in the folder are not closed'],
        [`${T().one} / Channel filters`, `show one ${store}, or only email, calls, chats or SMS`],
        ['Search box', 'name, email, subject or words from a message'],
        ['Right side of a ticket', 'status, priority, assignee, tags; Reply Desk; refunds; chargeback; the customer\'s Shopify orders and tracking'],
        ['Download', 'tickets for a date range as a spreadsheet (Excel, Google Sheets)'],
      ]),
      p('The list updates by itself; you never need to refresh. A number in the browser tab, like (3), means new activity while you were in another tab.'),
    ] },
    { id: 'answer', title: 'Answering a ticket', roles: TEAM, body: [
      ol([b('Read the customer\'s message and their orders'), ' on the right: order number, delivery date, tracking link, refunds.'],
        [b('Click Check policy'), ' (Reply Desk) when the request touches refunds, returns, shipping or cancellations. It tells you which policy applies and what to do, using the real order dates.'],
        [b('Write the reply.'), ' Start from ', b('Insert macro…'), ' for common answers, or ', b('Draft with AI'), ' for a first draft. Always read and edit an AI draft before sending.'],
        [b('Attach files'), ' if needed: up to 5 files, 10 MB each (return labels, instructions).'],
        ['Click ', b('Send'), ' (the ticket waits for the customer as Pending), or ', b('Send & Close'), ' if this fully solves it. Notes and logged calls/chats have the same two buttons.'],
        [b('AI check:'), ' for a few seconds the button says "Checking reply…". If it passes, the reply goes out. If a yellow box appears, fix what it lists with ', b('Edit my reply'), '; use ', b('Send anyway'), ' only when you are sure. Sending anyway is recorded.']),
      p(b('Reply via'), ' (the coloured button above the reply box) shows where your message goes; the line next to it shows who receives it. Click it to switch:'),
      table(['Choice', 'What happens'], [
        ['✉️ Email', 'sends the reply to the customer from the store’s support email'],
        ['💬 Chat, 📱 Text (SMS)', 'sends it to the customer when that store has the chat bubble or a phone number set up (the button says Send chat / Send text). Otherwise it only saves what you said on the ticket (Log chat / Log text). Tick "this is the customer’s message" to log what the customer said'],
        ['📞 Call', 'saves notes about a call on the ticket. To actually ring the customer, use 📞 Call customer at the top of the ticket'],
        ['📝 Internal note', 'your team only; customers never see notes. Use it for warehouse updates, approvals and hand-overs'],
        ['↪️ Forward', 'type an email address (warehouse, supplier, manager) and an optional note; the whole conversation is sent there from the store’s email. The ticket keeps its status'],
      ]),
      p('Each email shows only what the customer wrote this time. The older emails their mail app copies underneath are folded away: click ··· under a message to see them.'),
      p('Links in emails (https://…) are clickable and open in a new tab. Only open links you expect, like a Gmail forwarding confirmation; never type passwords into a page a customer sent.'),
      p('Customer photos show as thumbnails in the message; click to enlarge. Files over 15 MB (usually videos) show as "too large to import": ask the customer for a shorter clip or a photo.'),
    ] },
    { id: 'reply-desk', title: 'Virtuality CRM Reply Desk', roles: TEAM, body: [
      p('A full page that writes the best reply for a ticket. It reads the whole conversation (every email in and out, without the copied history), the store’s policies, your team’s saved rules, the customer’s Shopify order and good past replies.'),
      ol(['Open a ticket and click ', b('✨ Reply Desk ↗'), ' under the reply box. It opens in a new tab with the latest customer message, our previous reply and the customer’s name filled in. (', b('Reply Desk'), ' in the left menu opens it empty, for a message you paste in.)'],
        ['Optional: write a ', b('note'), ' for this reply (for example your boss’s instruction). Click ', b('+ Save this note as a rule'), ' if it should apply to every reply.'],
        ['Pick the ', b('Reply type'), ' (Email, Chat / SMS, Instagram DM, Instagram comment) and ', b('Length'), ', then ', b('Generate reply'), '.'],
        ['Read the reply and the ', b('Check before sending'), ' list; edit the text right in the box. ', b('Try again'), ' writes a new version.'],
        ['Click ', b('Put in ticket #…'), ': the reply appears in the ticket’s reply box in the other tab. Check it there, then Send. (Or ', b('Copy reply'), ' for chat apps.)'],
        ['Liked it? ', b('Save to past replies'), ' so future replies follow the same style.']),
      table(['Part', 'What it does'], [
        ['Store policies', 'the rules the reply must follow. Admins click + Add store policy (a section with the same name is updated). Everyone can read them.'],
        ['Saved rules', 'standing instructions for every reply, for this store or all stores; newest first. Delete one with ×.'],
        ['Past replies', 'good replies the team saved; new replies copy their tone and structure, not their facts.'],
      ]),
      p('The reply never invents order numbers, dates or refunds the policies don’t allow; anything it isn’t sure about goes in the checks. The AI needs ANTHROPIC_API_KEY in the hosting settings; until then the page says so.'),
    ] },
    { id: 'live-chat', title: 'Answering website chats', roles: TEAM, body: [
      p('Customers can chat from the bubble at the bottom right of a store’s website. Each chat becomes a ', b('Chat'), ' ticket in the queue for that store, with the usual notification.'),
      ol(['Open the Chat ticket. ', b('Reply via'), ' is already set to ', b('Chat'), ' and the button says ', b('Send chat'), '.'],
        ['Write your answer and click ', b('Send chat'), ' (or Send chat & Close). The customer sees it in the bubble within a few seconds, with your first name.'],
        ['Their next message lands in the same ticket and reopens it.']),
      p('The bubble says "We’re online" while at least one agent has the status ', b('Online'), '. When nobody is, customers must leave their email, and you can answer with ', b('Reply via → Email'), ' on the same ticket. If the customer has left the website, answer by Email too, so they don’t miss it.'),
      p('Internal notes and emails never show in the bubble; only Chat replies do.'),
    ] },
    { id: 'texts', title: 'Answering text messages (SMS)', roles: TEAM, body: [
      p('When a store has a phone number set up, texts to it arrive as ', b('SMS'), ' tickets for that store. More texts from the same customer join the same ticket (and reopen it).'),
      ol(['Open the SMS ticket. ', b('Reply via'), ' is set to ', b('Text (SMS)'), ' and the button says ', b('Send text'), '.'],
        ['Keep it short and plain: no links unless needed, no emoji overload. Sign with your first name and the store, e.g. "– Ana, Purenyx".'],
        ['Click ', b('Send text'), ' (or Send text & Close). It is sent from the store’s number and saved on the ticket.']),
      p('Picture messages show as links (📎) you can open. If the button says ', b('Log text'), ' instead, texting isn’t set up for that store yet: it only records what you sent from another phone.'),
      p('Customers who reply STOP are unsubscribed by the phone provider automatically; their texts won’t go out.'),
    ] },
    { id: 'calls', title: 'Answering and making phone calls', roles: TEAM, body: [
      p('When a store has a phone number, calls to it ring ', b('in the desk'), ' for every agent whose status is ', b('Online'), '. You need a headset or the computer’s speakers and microphone; the browser asks once for the microphone — click Allow.'),
      ol(['A yellow bar appears at the top: ', b('Incoming call · the caller’s number'), '. Every call opens its own ', b('Call'), ' ticket.'],
        ['Click ', b('Answer'), '. The call’s ticket opens and the call is yours (it is assigned to you). Everyone else stops ringing. ', b('Decline'), ' only stops your ring; it keeps ringing for others.'],
        ['On the call, use ', b('Mute'), ', ', b('Hold'), ' (the caller hears silence; tell them first) and ', b('Hang up'), '. Write what was agreed in the reply box with Reply via → Call, or as an internal note.']),
      p(b('Nobody answers?'), ' If no one is Online, or nobody picks up within about 25 seconds, the caller is asked to leave a voicemail (up to 2 minutes). It is saved on the ticket as 🎙 Voicemail with an audio player, and the ticket is reopened. If the caller hangs up first, the ticket shows 📵 Missed call — call them back.'),
      p(b('Calling a customer:'), ' on a ticket from a phone customer, click ', b('📞 Call customer'), ' at the top. It rings from the store’s number, so they see a number they know. When you hang up, "You called … · length" is added to the ticket.'),
      p('Set your status to Break or Meeting when you step away, so calls don’t ring at an empty desk. If the bar says the phone lost its connection, refresh the page.'),
    ] },
    { id: 'refunds', title: 'Logging refunds', roles: TEAM, body: [
      p(b('Log every refund you give'), ' in the ', b('Refunds'), ' panel on the right side of the ticket, right after you refund in Shopify: amount, currency, ', b('Refund (money back)'), ' or ', b('Store credit'), ', reason, order number and a short note.'),
      p('This is how the team\'s daily refund total is tracked. Logged the wrong amount? Remove your entry with × (click it twice) and log it again.'),
      h('h4', {}, 'Not sure? Ask the store manager first'),
      ol(['Fill in the same fields and add a note for the manager (why the customer should get it), then click ', b('Ask manager to approve'), ' instead of Log refund. Don’t refund in Shopify yet.'],
        ['The panel shows ', b('Waiting for manager approval'), '. It is not counted in the refund totals.'],
        ['You get a notification when the manager decides. Their reason appears on the request and as an internal note in the conversation.'],
        [b('Approved:'), ' refund it in Shopify, then click ', b('Mark as refunded'), '. Only then it counts in the totals.'],
        [b('Declined:'), ' don’t refund; tell the customer using the manager’s reason.']),
      p('Changed your mind before the manager decided? Remove the waiting request with ×.'),
    ] },
    { id: 'approvals', title: 'Approving refunds (store managers)', roles: DECIDERS, body: [
      p('Agents send refunds they are unsure about to the ', b('Approvals'), ' page. The number next to Approvals in the menu is how many are waiting; you also get a desktop notification for each new one.'),
      ol(['Open ', b('Approvals'), '. The ', b('Waiting'), ' tab shows each request: amount, type, reason, order, customer, the agent’s note, and a link to the ticket (click ', b('Open ticket'), ' to read the full conversation).'],
        ['Write ', b('why'), ' in the note box: optional when you approve, required when you decline. It is added to the ticket as your internal note, so the agent and team see it.'],
        ['Click ', b('Approve'), ' or ', b('Decline'), '. The agent is notified. After approval they refund in Shopify and mark it refunded.']),
      table(['Tab', 'Shows'], [
        ['Waiting', 'requests nobody has decided yet (any date)'],
        ['Approved', 'approved but not refunded in Shopify yet: follow up with the agent if they sit here'],
        ['Declined', 'declined, with your reason'],
        ['Refunded', 'approved and paid out; these count in the refund totals'],
        ['All', 'everything in the dates you picked'],
      ]),
      p(b('Report for the client:'), ' pick the dates (and a store if needed), then ', b('Download (Excel)'), '. It has a Summary (how many and how much waiting, approved, declined, refunded) and every request with who asked, who decided, the manager’s note and when it was refunded.'),
      p('Store managers can read every ticket, the reports and the team page, but cannot reply to customers, log refunds or change settings.'),
    ] },
    { id: 'new-ticket', title: 'Starting a new ticket (email, call, chat, SMS)', roles: TEAM, body: [
      ol(['Click ', b('New ticket'), ' above the ticket list.'],
        [b('Email:'), ` pick the ${store}, the customer's name and email, a subject and your message, then `, b('Send email'), `. It goes out from the ${store}'s support address with its signature, and the customer's reply comes back into the same ticket.`],
        [b('Call, Chat or SMS:'), ' choose the channel and direction, the customer\'s name and phone or email, a short subject, and what was said. Nothing is sent; it records the conversation.'],
        ['On an existing call/chat ticket, pick ', b('Chat'), ', ', b('Text (SMS)'), ' or ', b('Call'), ' under ', b('Reply via'), ' to add the next part.']),
      p('Use the customer\'s email when you have it: their Shopify orders then show beside the ticket.'),
    ] },
    { id: 'team', title: 'Working as a team', roles: TEAM, body: [
      ul([b('Take a ticket before you work on it:'), ' set ', b('Assignee'), ' to yourself. Unassigned tickets are fair game; someone else\'s are not, unless your lead asks.'],
        [b('👀 and ✍️ badges'), ' in the list and the yellow strip on a ticket show who else has it open or is typing. If a teammate is typing, pick another ticket.'],
        [b('"Already replied" warning:'), ' if a teammate answered while you were writing, your reply is held back. Click ', b('Show their reply'), ' (your text is kept), then send only if you are adding something new.'],
        [b('🔔 New activity:'), ' if the customer or a teammate adds something while you are writing, a bar appears at the top of the ticket. Click it to see the update; your draft stays.'],
        [b('Status:'), ' replying moves a ticket to ', b('Pending'), '; a customer reply moves it back to ', b('Open'), '; use Send & Close only when nothing is left to do.'],
        [b('Priority and tags:'), ' mark urgent cases (chargebacks, angry repeat contacts) as ', b('Urgent'), ', and use the agreed tags so reports stay clean.'],
        [b('Your status:'), ' top right, next to your name. Set ', b('Break'), ', ', b('Meeting'), ', ', b('Unavailable'), ' or ', b('Back office'), ' when you step away from tickets, and back to ', b('Online'), ' when you return. Admins see everyone\u2019s status and time in each status; closing the desk shows you as Offline.']),
    ] },
    { id: 'chargebacks', title: 'Chargebacks', roles: ['admin', 'chargeback', 'observer'], body: [
      p('The ', b('Chargebacks'), ' page lists every case, deadlines first: orange = evidence due within 3 days, red = overdue. Use the tabs to filter by status and the menu to pick one ', store, '.'),
      ol(['Open the customer\'s ticket and click ', b('Open a chargeback case'), ' in the ', b('Chargeback'), ' panel.'],
        ['Set the ', b('status'), ', the disputed ', b('amount'), ' and currency, the ', b('reason'), ', the ', b('evidence deadline'), ' and the ', b('order'), ', then ', b('Save'), '.'],
        ['Add a ', b('chargeback note'), ' each time you do something: what you sent, what you are waiting for. Notes are separate from the agents\' notes.'],
        ['When the bank decides, set ', b('Won'), ', ', b('Lost'), ' or ', b('Accepted / refunded'), '. Won fills the amount won from the disputed amount and Lost fills the amount lost, unless you type your own (for example a partial win, or a fee lost on a won case).']),
      table(['Status', 'Use it when'], [
        ['New', 'just opened; nothing done yet'],
        ['Pending documents', 'you are collecting evidence (tracking, delivery photo, chat history)'],
        ['Evidence submitted', 'evidence sent to Shopify / the processor'],
        ['Under review (bank)', 'waiting for the bank\'s decision'],
        ['Won / Lost', 'the bank decided'],
        ['Accepted / refunded', 'the store accepted the chargeback or refunded instead'],
      ]),
      p('The panel shows ', b('Pending'), ', ', b('Won'), ' and ', b('Lost'), ' amounts; the Reports page totals them, with the win rate and deadlines coming up.'),
      S.me.role === 'chargeback' ? p('Your access: you can read every ticket and update only the Chargeback panel. You cannot reply to customers or change tickets or settings.') : null,
    ] },
    { id: 'integrations', title: 'Integrations: connecting stores, email and Shopify', roles: ['admin'], body: [
      p('Everything here is on the ', b('Integrations'), ' page (admins only). Each ', store, ' has its own card with its email and, for e-commerce, its Shopify connection.'),
      h('h4', {}, `1. Add a ${store}`),
      ol(['Integrations → ', b(`Add ${store === 'store' ? 'a store' : 'an inbox'}`), `: type the name (for example the brand, or "Sales"). Only the name is required.`],
        ['Optional: an email ', b('Signature'), ' added under every reply from this ', store, '.'],
        ['Click ', b(`Add ${store}`), '. Its card appears at the top of the page.']),
      h('h4', {}, '2. Connect its email: pick one way'),
      table(['Way', 'Best when', 'How'], [
        ['Forwarding (recommended)', 'any provider: Gmail, Google Workspace, Zoho, Outlook', 'copy the address shown under "Forward support emails to" (Copy button) into the mailbox’s auto-forward setting. Step by step for Gmail is just below.'],
        ['Gmail app password (IMAP)', 'a Gmail mailbox, today, no domain needed', 'in the mailbox’s Google Account: Security → 2-Step Verification on → App passwords → create "Support Desk". Then on the card: Other ways to connect an inbox → Gmail app password / Zoho / other (IMAP). IMAP imap.gmail.com 993, SMTP smtp.gmail.com 465, the full email as username, the app password → Test and connect.'],
        ['Zoho or other IMAP', 'Zoho Mail or any mailbox with IMAP/SMTP', 'same form. Zoho: imap.zoho.com 993 and smtp.zoho.com 465 with a Zoho app password. Others: ask the email provider for their IMAP/SMTP servers.'],
      ]),
      p('With an IMAP connection, new emails arrive within about a minute; with forwarding, within seconds. If the card shows a red sync error, reconnect the mailbox with a new app password.'),
      h('h4', {}, 'Phone & text number'),
      p('Each ', store, ' card has a ', b('Phone & text number'), ' box. Type the Telnyx number that belongs to that ', store, ' (like +1 312 555 0100) and click ', b('Save number'), '. Texts to it then arrive as SMS tickets for that ', store, ', and replies go out from it. In Telnyx, the number’s messaging webhook must point to the desk’s /telnyx/webhook address (whoever hosts the desk sets this up once).'),
      h('h4', {}, 'Live chat bubble on a store’s website'),
      ol(['On the ', store, '’s card, find ', b('Live chat bubble'), '. Tick ', b('Show the chat bubble on this store’s website'), ', write a greeting (optional), then ', b('Save chat settings'), '.'],
        ['Click ', b('Copy code'), ' next to the one line of code that appears.'],
        ['In Shopify: ', b('Online Store → Themes'), ' → ⋯ next to the live theme → ', b('Edit code'), ' → ', b('layout/theme.liquid'), '. Paste the line just above ', h('code', {}, '</body>'), ' and Save.'],
        ['Open the store’s website: the bubble appears at the bottom right, in your company colour. Send a test message and answer it from the desk.']),
      p('To hide the bubble, untick the box and save (the code can stay in the theme). If the code was shared somewhere it shouldn’t be, click ', b('Make a new code'), ' and paste the new one into the theme.'),
      h('h4', {}, 'Gmail forwarding, step by step'),
      ol(['On the ', store, '’s card, click ', b('Copy'), ' next to "Forward support emails to".'],
        ['Sign in to that Gmail (the support mailbox) → ⚙️ → ', b('See all settings'), ' → ', b('Forwarding and POP/IMAP'), ' → ', b('Add a forwarding address'), ' → paste → Next → Proceed → OK.'],
        ['Gmail sends a confirmation email, which arrives in the desk as a ticket within seconds. Open it. It has two links: click the ', b('first'), ' one, under "To allow … please click the link below to confirm" (its address contains /vf-). The second link is the ', b('cancel'), ' link (it contains /uf-) and blocks forwarding.'],
        ['The page should say the mailbox "may now forward mail". If it says "will not be allowed", the cancel link was used: remove the address in Gmail and start again from step 2.'],
        ['Back in Gmail’s Forwarding and POP/IMAP, refresh the page, choose ', b('Forward a copy of incoming mail to'), ' the desk address, pick ', b('keep Gmail’s copy in the Inbox'), ', then ', b('Save Changes'), ' at the bottom.'],
        ['Gmail now shows "You are forwarding your email to …" at the top. Test from a different email account: Gmail does not forward emails a mailbox sends to itself, nor emails that land in Spam.']),
      p('Zoho, Outlook and others work the same way in their auto-forwarding settings: add the desk address, confirm it, switch forwarding on.'),
      h('h4', {}, '3. Set up replies (forwarding only)'),
      ol(['On the card: ', b('Set up replies'), '.'],
        ['Reply-from address = the store’s support email; username = same; ', b('App password'), ' = that mailbox’s app password; SMTP server and port (Gmail: smtp.gmail.com, 465; Zoho: smtp.zoho.com, 465).'],
        [b('Test and save'), '. Replies now go out from the ', store, '’s own address. Without this, replies stay inside the desk.']),
      p('"Could not log in to that mail server": usually a wrong app password (create a new one, paste it without spaces). If every attempt takes about 15 seconds and then fails, the hosting plan is blocking email sending; ask whoever hosts the desk.'),
      isEcomHelp() ? h('div', {},
        h('h4', {}, '4. Connect Shopify (read-only)'),
        ol(['The store owner creates one app in Shopify: any store’s admin → Settings → Apps → Develop apps → ', b('Build apps using Dev Dashboard'), ' → Create app "Support Desk".'],
          ['Admin API scopes (read-only): read_customers, read_orders, read_fulfillments, read_shopify_payments_disputes. Release the version and install the app on every store. One app covers all stores in the same Shopify account.'],
          ['The owner sends you the app’s ', b('Client ID'), ' and ', b('Client secret'), ' through a secure channel.'],
          ['On each store’s card: ', b('Connect Shopify'), ' → the store’s ', b('.myshopify.com'), ' address, Client ID, Client secret → ', b('Save Shopify'), ' → ', b('Test Shopify'), ' should say "Connected".']),
        p('The desk can only read orders, customers, fulfillment and disputes; it cannot change anything in Shopify.')) : null,
      h('h4', {}, 'Removing'),
      p(b('Remove'), ' on a card disconnects its email. A ', store, ' that already has tickets can’t be deleted, so its history stays intact.'),
      h('h4', {}, 'Coming next'),
      p('Twilio phone and SMS, a live chat widget, Outlook sign-in, Chargeblast dispute alerts, Slack and webhooks for Zapier.'),
    ] },
    { id: 'settings', title: 'Settings admins can change', roles: ['admin'], body: [
      p('Open ', b('Settings'), ' in the left menu. Agents and other roles only see My display; admins see everything below.'),
      table(['Setting', 'Where', 'What it does and how'], [
        ['Company name', 'Company branding', 'shown at the top of the desk, the sign-in page, survey emails and this Help Center. Type it, then Save branding.'],
        ['Logo and background picture', 'Company branding', 'choose a PNG, JPEG or WebP file for each, then Save branding. The background shows behind the top bar and on the sign-in page.'],
        ['Accent colour', 'Company branding', 'the colour of buttons and highlights. Pick a colour, then Save branding.'],
        ['Business type', 'Company branding', 'E-commerce = stores + Shopify. General business = plain inboxes (Support, Sales…), no Shopify anywhere. The page reloads after you change it.'],
        ['AI check before sending', 'Company branding', 'tick "Check every reply with AI before it is sent" to review each reply against the policies and order facts before it goes out. Untick to switch off.'],
        ['Authenticator codes (2FA)', 'Company branding', 'off by default: people sign in with Google only (their email must be on the People list). Tick "Also require an authenticator code" to ask everyone for a 6-digit code after Google sign-in. Untick to switch off.'],
        ['Satisfaction surveys', 'Company branding', 'tick "Email customers a 1–5 satisfaction survey" and choose when (right away, 1 hour, 4 hours, 1 day after closing). Only sent in live mode, for email tickets.'],
        ['People and access', 'People', 'type an email (+ name), pick Agent, Admin, Store manager, Chargeback team or View only, click Add person. Change someone’s role with the dropdown in their row; "Approved · remove" blocks them from signing in (click again to let them back). The 2FA column shows who finished setup.'],
        [`${T().one} policies`, `${T().one} policies`, `choose a ${store}, fill in each section (Refunds, Returns, Shipping…), Add section for anything else, then Save policies. The policy check and the AI check only know what is written here, so keep it exact (days, conditions, exceptions).`],
        ['Folders', 'Folders', 'add a folder with a name and colour; tick "hide its tickets from the inbox" for folders like Spam. Rename or recolour a folder in its row; Delete (click twice) removes the folder and puts its tickets back in the inbox.'],
        ['Macros', 'Macros', `saved replies agents insert with "Insert macro…". Give a name and the text, optionally limit it to one ${store}, then Add macro.`],
        ['Theme, text size, notifications', 'My display', 'per person: Light, Dark or Coffee; Small, Normal or Large text; desktop notifications on or off. Everyone can change their own.'],
      ]),
      p(b('Also remember:'), ' every new person must be added in Google Cloud → Google Auth Platform → Audience → ', b('Test users'), ' as well as in People, or Google blocks their sign-in.'),
      h('h4', {}, 'Hosting settings (done by whoever hosts the desk)'),
      p('These live in the hosting account (Railway → the desk’s service → Variables), not in Settings. Ask your provider to change them:'),
      table(['Setting', 'What it controls'], [
        ['SEND_MODE', '"draft" = test mode (replies saved as drafts, nothing reaches customers); "live" = replies and surveys are really sent.'],
        ['ANTHROPIC_API_KEY', 'turns on the Reply Desk, Check policy, Draft with AI and the AI check before sending.'],
        ['INBOUND_DOMAIN + INBOUND_SECRET', 'turns on the forwarding addresses (needs a domain with Cloudflare Email Routing).'],
        ['GOOGLE_CLIENT_ID / SECRET', 'the "Sign in with Google" button.'],
        ['TELNYX_API_KEY / TELNYX_PUBLIC_KEY', 'turn on sending texts (and calls) through Telnyx, and let the desk check that incoming texts and calls really come from Telnyx. Both are in Telnyx → Keys & Credentials.'],
        ['TELNYX_CONNECTION_ID', 'the ID of the Telnyx Voice API (Call Control) application the store numbers are on; its webhook URL is https://<your desk address>/telnyx/webhook. Turns on incoming calls.'],
        ['TELNYX_CREDENTIAL_CONNECTION_ID', 'the ID of a Telnyx SIP connection set to "Credentials" (with an outbound voice profile). The desk makes one phone login per agent on it, so calls ring in the browser and agents can call out.'],
        ['RESET_2FA_EMAIL', 'emergency only: clears authenticator codes for that email at the next restart. Remove it after use.'],
      ]),
      p('Sending replies through Gmail or Zoho (Set up replies) needs a hosting plan that allows outgoing email; on Railway that is the Pro plan.'),
    ] },
    { id: 'reports', title: 'Reports, Team and downloads', roles: ['admin', 'observer'], body: [
      p('Open ', b('Reports'), ' in the left menu. Pick the dates (Today, last 7/30/90 days, this month or custom) and, if you like, one ', store, '. Everything uses your own time zone.'),
      table(['Section', 'What you see'], [
        ['Top numbers', 'tickets created and closed, open now, first response and resolution time (median), replies sent, satisfaction, AI reply check'],
        ['Tickets per day', 'created vs closed per day; hover a day, or switch to a table'],
        ['Refunds', 'refunded today and in the range, store credit, per day, by agent, by ' + store + ' and by reason'],
        ['Chargebacks', 'cases opened, won, lost, win rate, amounts won/lost/pending, evidence due in the next 3 days'],
        ['By agent', 'replies, tickets closed, first response, AI checks, times sent despite a warning, satisfaction'],
        ['Time in each status', 'hours each person spent Online, on Break, in a Meeting, Unavailable or in Back office (only while their desk was open)'],
        ['Customer satisfaction (survey)', 'average stars, number of ratings, happy customers (4–5 stars), how many 5★…1★ were given, and a table of stars per agent'],
      ]),
      h('h4', {}, 'Reading customer feedback'),
      ol(['In ', b('Customer satisfaction'), ', the ', b('By agent'), ' table shows each agent\u2019s average, number of ratings, happy %, and how many of each star they got (1★ and 2★ in red).'],
        ['Click ', b('Feedback'), ' on an agent\u2019s row to see only their ratings, or use the filters: ', b('agent'), ', the ', b('star'), ' buttons (pick one or more, for example 1★ and 2★ for unhappy customers), and ', b('Only with a comment'), '.'],
        ['Each rating shows the stars, the customer\u2019s comment, who handled it, the ', store, ' and the date. Click the subject to open the ticket. ', b('Show more'), ' loads older ones.']),
      p('Surveys only arrive if an admin has turned them on (Settings → Company branding) and the desk is in live mode.'),
      h('h4', {}, 'Download'),
      p(b('Download (Excel)'), ' next to the dates saves the whole report as one workbook: Summary, Per day, Agents, Status time, Stores, Channels, Refunds, Chargebacks, Ratings by agent, and Survey responses (every rating with its comment).'),
      h('h4', {}, 'Team'),
      p(b('Team'), ' (left menu) shows who is Online, on Break, in a Meeting, Unavailable, in Back office or Offline right now, for how long, and when they were last seen. Offline means their desk isn\u2019t open.'),
    ] },
    { id: 'rules', title: 'House rules', roles: TEAM, body: [
      ul('Never promise a refund, replacement or discount the policy doesn\'t allow; when unsure, add an internal note and ask your lead.',
        'Never invent order numbers, dates or tracking: copy them from the order panel.',
        'Read every AI draft before sending; you are responsible for what goes out.',
        'Close only when the customer has everything they need.',
        'Keep customer details inside the desk: no screenshots or copies to personal chats.',
        'Sign out on shared computers (top right).'),
    ] },
    { id: 'problems', title: 'Problems and getting help', roles: ALL, body: [
      table(['Problem', 'What to do'], [
        ['Can\'t sign in / Google blocks you', 'ask your admin to add your email as a user and as a Google test user'],
        ['Authenticator code rejected', 'wait for the next code; after 5 tries wait 10 minutes'],
        ['Lost or new phone', 'ask your admin to reset your 2FA'],
        ['The admin is locked out of 2FA', 'in Railway, support-desk, Variables: add RESET_2FA_EMAIL = the admin’s email and deploy. Sign in with Google, scan the new QR code, then delete the variable'],
        ['Orders don\'t show for a customer', 'check the email matches their Shopify account; tell your lead if "Shopify not reachable" shows'],
        [`A ${store}'s emails stopped arriving`, `tell your admin which ${store} and since when`],
        ['(Admins) Forwarding set up but nothing arrives', 'in Gmail → Forwarding and POP/IMAP check that "Forward a copy of incoming mail to" is selected and saved, and that the address is verified (not "Verify … Re-send email"). Test from another account, and check the email is not in Gmail Spam'],
        ['A reply failed to send', 'try again in a minute. If it keeps failing, tell your admin: the store’s Reply settings (app password) may need renewing'],
        ['A customer’s email looks short', 'the older emails they copied underneath are folded away: click ··· under the message'],
        ['Something looks out of date after an update', 'reload the page (Ctrl + Shift + R)'],
        ['Anything else', 'message your admin with a screenshot (no passwords or codes in it)'],
      ]),
    ] },
  ];
}

export function renderHelp() {
  const main = document.getElementById('main');
  const mine = sections().filter((s) => s.roles.includes(S.me.role));
  const blocks = mine.map((s) => ({ s, el: h('section', { class: 'help-sec', id: `help-${s.id}` }, h('h3', {}, s.title), ...s.body) }));
  const empty = h('p', { class: 'muted', hidden: true }, 'Nothing matches. Try another word, or ask your admin.');
  const toc = h('nav', { class: 'help-toc', 'aria-label': 'Help topics' }, blocks.map(({ s }) => h('a', { href: `#help-${s.id}`, onclick: (e) => { e.preventDefault(); document.getElementById(`help-${s.id}`)?.scrollIntoView({ behavior: 'smooth' }); } }, s.title)));
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search help: folder, refund, forward, theme, chargeback, download…', 'aria-label': 'Search help', oninput: () => {
    const q = search.value.trim().toLowerCase();
    let shown = 0;
    for (const { s, el } of blocks) {
      const hit = !q || el.textContent.toLowerCase().includes(q);
      el.hidden = !hit;
      toc.querySelector(`a[href="#help-${s.id}"]`).hidden = !hit;
      if (hit) shown++;
    }
    empty.hidden = shown > 0;
  } });
  mount(main, h('div', { class: 'page help' },
    h('h2', {}, 'Help Center'),
    h('p', { class: 'muted' }, `How to use ${S.branding?.companyName || 'the support desk'}. What you see here matches your access level.`),
    search, toc, empty, ...blocks.map((x) => x.el)));
}
