import { h, mount } from '../dom.js';
import { S, T } from '../state.js';

// Help Center: the agent guide built into the desk. Sections are shown by access level; a search box filters them.
const b = (t) => h('b', {}, t);
const p = (...k) => h('p', {}, ...k);
const ol = (...items) => h('ol', {}, items.map((i) => h('li', {}, ...[].concat(i))));
const ul = (...items) => h('ul', {}, items.map((i) => h('li', {}, ...[].concat(i))));
const table = (head, rows) => h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, head.map((c) => h('th', {}, c)))),
  h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, i) => h('td', {}, i === 0 ? b(c) : c))))));

const ALL = ['admin', 'agent', 'chargeback', 'observer'];
const TEAM = ['admin', 'agent'];

function sections() {
  const store = T().lower;
  return [
    { id: 'sign-in', title: 'First sign-in (5 minutes)', roles: ALL, body: [
      ol(['Bookmark this page: ', h('a', { href: location.origin }, location.host), '.'],
        ['Click ', b('Sign in with Google'), ' and choose the Google account your admin added. If Google says "hasn\'t verified this app", click ', b('Continue'), '.'],
        ['Install ', b('Google Authenticator'), ' on your phone (free). Scan the QR code on screen, then type the 6-digit code. You enter a fresh code each time you sign in.'],
        ['Go to ', b('Settings → My display'), ': choose Light, Dark or Coffee and your text size, then click ', b('Turn on desktop notifications'), ' and allow them.']),
      p('Never share your codes or screenshots of the QR code. Five wrong codes lock you out for 10 minutes. If you lose or change your phone, tell your admin straight away to reset your 2FA.'),
    ] },
    { id: 'around', title: 'Finding your way around', roles: ALL, body: [
      p('The screen has three parts: the menu on the left, the ticket list in the middle, and the open ticket on the right.'),
      table(['Where', 'What it\'s for'], [
        ['Open', 'every ticket waiting for an answer'],
        ['Assigned to me', 'your tickets; start your shift here'],
        ['Unassigned', 'new tickets nobody has taken yet'],
        ['Pending', 'you replied and are waiting for the customer'],
        ['Closed', 'finished; a customer reply reopens it automatically'],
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
        [b('Tick "and close"'), ' if this fully solves it, then click ', b('Send'), '.'],
        [b('AI check:'), ' for a few seconds the button says "Checking reply…". If it passes, the reply goes out. If a yellow box appears, fix what it lists with ', b('Edit my reply'), '; use ', b('Send anyway'), ' only when you are sure. Sending anyway is recorded.']),
      p(b('Internal note'), ' (tab above the reply box) is for your team only; customers never see notes. Use it for warehouse updates, approvals and hand-overs.'),
      p('Customer photos show as thumbnails in the message; click to enlarge. Files over 15 MB (usually videos) show as "too large to import": ask the customer for a shorter clip or a photo.'),
    ] },
    { id: 'refunds', title: 'Logging refunds', roles: TEAM, body: [
      p(b('Log every refund you give'), ' in the ', b('Refunds'), ' panel on the right side of the ticket, right after you refund in Shopify: amount, currency, ', b('Refund (money back)'), ' or ', b('Store credit'), ', reason, order number and a short note.'),
      p('This is how the team\'s daily refund total is tracked. Logged the wrong amount? Remove your entry with × (click it twice) and log it again.'),
    ] },
    { id: 'new-ticket', title: 'Starting a new ticket (email, call, chat, SMS)', roles: TEAM, body: [
      ol(['Click ', b('New ticket'), ' above the ticket list.'],
        [b('Email:'), ` pick the ${store}, the customer's name and email, a subject and your message, then `, b('Send email'), `. It goes out from the ${store}'s support address with its signature, and the customer's reply comes back into the same ticket.`],
        [b('Call, Chat or SMS:'), ' choose the channel and direction, the customer\'s name and phone or email, a short subject, and what was said. Nothing is sent; it records the conversation.'],
        ['On an existing call/chat ticket, use ', b('Log customer message'), ' or ', b('Log our reply'), ' to add the next part.']),
      p('Use the customer\'s email when you have it: their Shopify orders then show beside the ticket.'),
    ] },
    { id: 'team', title: 'Working as a team', roles: TEAM, body: [
      ul([b('Take a ticket before you work on it:'), ' set ', b('Assignee'), ' to yourself. Unassigned tickets are fair game; someone else\'s are not, unless your lead asks.'],
        [b('👀 and ✍️ badges'), ' in the list and the yellow strip on a ticket show who else has it open or is typing. If a teammate is typing, pick another ticket.'],
        [b('"Already replied" warning:'), ' if a teammate answered while you were writing, your reply is held back. Click ', b('Show their reply'), ' (your text is kept), then send only if you are adding something new.'],
        [b('🔔 New activity:'), ' if the customer or a teammate adds something while you are writing, a bar appears at the top of the ticket. Click it to see the update; your draft stays.'],
        [b('Status:'), ' replying moves a ticket to ', b('Pending'), '; a customer reply moves it back to ', b('Open'), '; tick "and close" only when nothing is left to do.'],
        [b('Priority and tags:'), ' mark urgent cases (chargebacks, angry repeat contacts) as ', b('Urgent'), ', and use the agreed tags so reports stay clean.']),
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
    { id: 'admin', title: 'For admins', roles: ['admin'], body: [
      ul([b('Add people:'), ' Settings → People. Pick Admin, Agent, Chargeback team or View only. Also add their email in Google Cloud → Google Auth Platform → Audience → Test users, or Google blocks their sign-in.'],
        [b(`Add a ${store}:`), ' Integrations → Add. Connect its email (forwarding address, or Gmail app password / Zoho / IMAP) and, for e-commerce, its Shopify keys.'],
        [b('Policies and macros:'), ` Settings. The policy check and the AI check only know what is written in each ${store}'s policies.`],
        [b('Reports:'), ' volume, response times, per-agent results, refunds, chargebacks and customer satisfaction, for any date range in your time zone.'],
        [b('Branding and options:'), ' Settings → Company branding: name, logo, background, business type, AI check before sending, satisfaction surveys.']),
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
        ['Orders don\'t show for a customer', 'check the email matches their Shopify account; tell your lead if "Shopify not reachable" shows'],
        [`A ${store}'s emails stopped arriving`, `tell your admin which ${store} and since when`],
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
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search help: refund, chargeback, 2FA, download…', 'aria-label': 'Search help', oninput: () => {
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
