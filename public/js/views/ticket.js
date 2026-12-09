import { api } from '../api.js';
import { h, mount, when, tagColor, linkify, splitQuoted } from '../dom.js';
import { S, toast, errText, canWrite, isEcom } from '../state.js';
import { disputePanel } from '../disputes.js';
import { refundPanel } from '../refunds.js';

export async function renderTicket(area, id, onChange) {
  leaveTicket();
  area.dataset.id = String(id);
  mount(area, h('div', { class: 'empty' }, 'Loading…'));
  let d;
  try { d = await api('GET', `/api/tickets/${id}`); } catch { mount(area, h('div', { class: 'empty' }, 'Ticket not found.')); return; }
  const t = d.ticket;
  const reload = async () => { await onChange(); if (area.dataset.id === String(id)) renderTicket(area, id, onChange); };
  const lastSeen = d.messages.at(-1)?.id || 0;
  const presenceBanner = h('div', { class: 'presence', hidden: true, role: 'status' });
  const activity = h('button', { class: 'activity', type: 'button', hidden: true, onclick: () => renderTicket(area, id, onChange) }, '🔔 New activity on this ticket. Show it');
  onActivity = () => {
    if (area.dataset.id !== String(id)) return;
    const box = area.querySelector('.composer textarea');
    const busy = box && box.value.trim();
    if (busy || area.querySelector('.files .chip')) activity.hidden = false; // keep the agent's draft and files in place
    else renderTicket(area, id, onChange);
  };
  banner = presenceBanner;
  const isEmail = t.channel === 'email';
  const items = [
    ...d.messages.map((m) => ({ kind: m.direction, at: m.createdAt, who: m.direction === 'in' ? (t.customer.name || m.from || 'Customer') : (m.sentBy || m.from || 'Agent'), body: m.body, mode: m.mode, channel: m.channel, fwd: m.kind === 'forward' ? m.to : null, attachments: m.attachments || [] })),
    ...d.notes.map((n) => ({ kind: 'note', at: n.createdAt, who: n.author.name || 'Agent', body: n.body })),
  ].sort((a, b) => new Date(a.at) - new Date(b.at));
  const CH = { email: 'Email', chat: 'Chat', sms: 'Text', call: 'Call' };
  const timeline = h('div', { class: 'timeline' }, items.length ? items.map((m) => h('article', { class: 'msg ' + m.kind + (m.fwd ? ' fwd' : '') },
    h('header', {}, h('b', {}, m.who), m.kind === 'note' ? h('span', {}, 'internal note') : null,
      m.fwd ? h('span', { class: 'pill fwd' }, `↪ Forwarded to ${m.fwd}`) : m.channel ? h('span', { class: 'pill ch-' + m.channel }, CH[m.channel]) : null, m.mode === 'draft' ? h('span', { class: 'badge draft' }, 'saved as draft') : null, h('span', {}, when(m.at))),
    messageBody(m.body), attachmentList(m.attachments))) : h('div', { class: 'empty' }, 'No messages yet.'));

  const conv = h('div', { class: 'conv' },
    h('div', { class: 'conv-head' }, presenceBanner, activity, h('h2', {}, h('button', { class: 'tnum copy', type: 'button', title: 'Copy ticket number', 'aria-label': `Copy ticket number #${t.number}`,
      onclick: async () => { try { await navigator.clipboard.writeText('#' + t.number); toast(`#${t.number} copied`); } catch { toast(`Ticket number: #${t.number}`); } } }, '#' + t.number, h('span', { 'aria-hidden': 'true', class: 'copy-ic' }, ' ⧉')), ' ', t.subject), h('div', { class: 'row pills' }, h('span', { class: 'pill st-' + t.status }, t.status), h('span', { class: 'pill ch-' + t.channel }, t.channel), t.storeName ? h('span', { class: 'pill store' }, t.storeName) : null, t.call && document.body.classList.contains('has-phone') && canWrite() ? h('button', { type: 'button', class: 'btn call-btn', onclick: () => window.dispatchEvent(new CustomEvent('desk:call', { detail: { ticketId: t.id, to: t.call.to, from: t.call.from } })) }, `📞 Call customer · ${t.call.to}`) : null), h('div', { class: 'muted' }, [ [t.customer.name, t.customer.email && !t.customer.email.endsWith('@phone.local') ? `<${t.customer.email}>` : ''].filter(Boolean).join(' ')].filter(Boolean).join(' · '))),
    timeline, canWrite() ? composer(t, isEmail, reload, id, lastSeen, () => { const fresh = Date.now() - lastKey > 8000; lastKey = Date.now(); if (fresh) beat(id); }) : null);
  const side = S.me.role === 'chargeback'
    ? h('aside', { class: 'side' }, disputePanel(id), refundPanel(id), customerPanel(t), fields(t, onChange))
    : h('aside', { class: 'side' }, fields(t, onChange), policyPanel(id), refundPanel(id), disputePanel(id), customerPanel(t));
  mount(area, conv, side);
  timeline.scrollTop = timeline.scrollHeight;
  startPresence(area, id);
}

function composer(t, isEmail, onChange, id, lastSeen, onType) {
  // Where this reply goes. Email really sends; chat, text and call are logged on the ticket (live chat/SMS sending is not connected yet).
  const realEmail = !!t.customer.email && !t.customer.email.endsWith('@phone.local');
  const MODES = [
    ['email', '✉️', 'Email', realEmail], ['chat', '💬', 'Chat', true], ['sms', '📱', 'Text (SMS)', true],
    ['call', '📞', 'Call', true], ['note', '📝', 'Internal note', true], ['forward', '↪️', 'Forward', true],
  ].filter((m) => m[3]);
  let mode = MODES.some((m) => m[0] === t.channel) ? t.channel : MODES[0][0];
  const isLog = () => ['chat', 'sms', 'call'].includes(mode);
  const ta = h('textarea', { class: 'input', 'aria-label': 'Message', oninput: () => { drafts.set(id, ta.value); onType(); } });
  ta.value = drafts.get(id) || '';
  const clash = h('div', { class: 'clash', hidden: true, role: 'alert' });
  const qaBox = h('div', { class: 'qa', hidden: true, role: 'alert' });
  let qaDone = null; // { text, checkId, verdict } for the text that was last checked
  const close = h('input', { type: 'checkbox' });
  let files = [];
  const fileList = h('div', { class: 'files' });
  const drawFiles = () => mount(fileList, files.map((f, i) => h('span', { class: 'chip' }, `📎 ${f.name} (${kb(f.size)})`,
    h('button', { class: 'x', type: 'button', 'aria-label': `Remove ${f.name}`, onclick: () => { files.splice(i, 1); drawFiles(); } }, '×'))));
  const picker = h('input', { type: 'file', multiple: true, hidden: true, onchange: (e) => {
    const add = [...e.target.files];
    e.target.value = '';
    if (files.length + add.length > 5) return toast('You can attach up to 5 files.');
    if (add.some((f) => f.size > 10 * 1024 * 1024)) return toast('Each file must be 10 MB or smaller.');
    files = files.concat(add); drawFiles();
  } });
  const attach = h('button', { class: 'btn', type: 'button', onclick: () => picker.click() }, 'Attach files');
  const macroSel = h('select', { class: 'input', 'aria-label': 'Insert macro', onchange: async (e) => {
    if (!e.target.value) return;
    try { const r = await api('POST', `/api/macros/${e.target.value}/render`, { ticketId: id }); ta.value = (ta.value ? ta.value + '\n\n' : '') + r.text; } catch (x) { toast(errText(x)); }
    e.target.value = '';
  } }, h('option', { value: '' }, 'Insert macro…'));
  api('GET', `/api/macros?storeId=${t.storeId || ''}`).then((r) => r.macros.forEach((m) => macroSel.appendChild(h('option', { value: m.id }, m.name)))).catch(() => {});
  const ai = h('button', { class: 'btn', type: 'button', onclick: async () => {
    ai.disabled = true; ai.textContent = 'Drafting…';
    try { ta.value = (await api('POST', `/api/tickets/${id}/draft`)).text; } catch (x) { toast('AI draft failed. Try again.'); }
    ai.disabled = false; ai.textContent = 'Draft with AI';
  } }, 'Draft with AI');
  const draft = () => S.config.sendMode === 'draft';
  const fromCustomer = h('input', { type: 'checkbox', onchange: () => { send.textContent = sendLabel(); sendClose.textContent = closeLabel(); } });
  const LOG = { chat: 'chat', sms: 'text', call: 'call' };
  const sendLabel = () => (mode === 'note' ? 'Add note'
    : mode === 'email' ? (draft() ? 'Save as draft' : 'Send')
      : mode === 'forward' ? (draft() ? 'Save forward as draft' : 'Forward')
        : fromCustomer.checked ? `Log customer ${LOG[mode]}` : mode === 'chat' && t.chatLive ? 'Send chat' : mode === 'sms' && t.smsReady ? 'Send text' : `Log ${LOG[mode]}`);
  const fwdTo = h('input', { class: 'input', type: 'email', placeholder: 'name@example.com', 'aria-label': 'Forward to' });
  const send = h('button', { class: 'btn primary', type: 'submit', onclick: () => { close.checked = false; } }, sendLabel());
  const closeLabel = () => (mode === 'email' ? (draft() ? 'Save draft & Close' : 'Send & Close') : mode === 'note' ? 'Add note & Close'
    : mode === 'sms' && t.smsReady && !fromCustomer.checked ? 'Send text & Close' : mode === 'chat' && t.chatLive && !fromCustomer.checked ? 'Send chat & Close' : 'Log & Close');
  const sendClose = h('button', { class: 'btn send-close', type: 'button', onclick: () => { close.checked = true; box.requestSubmit(); } }, closeLabel());
  const viaBtn = h('button', { class: 'via', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' });
  const menu = h('div', { class: 'via-menu', role: 'menu', hidden: true });
  const toLine = h('div', { class: 'to' });
  const closeMenu = () => { menu.hidden = true; viaBtn.setAttribute('aria-expanded', 'false'); };
  viaBtn.onclick = () => { menu.hidden = !menu.hidden; viaBtn.setAttribute('aria-expanded', String(!menu.hidden)); };
  const tabs = h('div', { class: 'via-row' }, h('div', { class: 'via-wrap' }, viaBtn, menu), toLine);
  let force = false;
  let qaOverride = false;
  // After-reply QA: the AI reviews the reply against the policies and order before it goes out.
  const runQa = async (text) => {
    if (!S.branding?.replyQa) return { ok: true };
    if (qaDone && qaDone.text === text && (qaDone.verdict !== 'review' || qaOverride)) return { ok: true, checkId: qaDone.checkId };
    send.textContent = 'Checking reply…';
    let res;
    try { res = await api('POST', `/api/tickets/${id}/qa`, { body: text }); } catch { return { ok: true }; } finally { send.textContent = sendLabel(); }
    qaDone = { text, checkId: res.checkId, verdict: res.qa.verdict };
    if (res.qa.verdict === 'pass') { toast('✓ AI check passed'); return { ok: true, checkId: res.checkId }; }
    if (res.qa.verdict === 'unavailable') { toast('AI check unavailable, sending without it.'); return { ok: true, checkId: res.checkId }; }
    const LABEL = { policy: 'Policy', facts: 'Wrong facts', promise: 'Promise', missing: 'Not answered', tone: 'Tone', other: 'Check' };
    mount(qaBox, h('b', {}, `AI check: ${res.qa.issues.length} thing${res.qa.issues.length === 1 ? '' : 's'} to look at before sending`),
      res.qa.summary ? h('p', { class: 'muted' }, res.qa.summary) : null,
      h('ul', {}, res.qa.issues.map((i) => h('li', {}, h('span', { class: 'badge' }, LABEL[i.type] || 'Check'), ' ', i.text, i.policySection ? h('span', { class: 'muted' }, ` (${i.policySection})`) : null))),
      h('div', { class: 'row' },
        h('button', { class: 'btn', type: 'button', onclick: () => { qaBox.hidden = true; ta.focus(); } }, 'Edit my reply'),
        h('button', { class: 'btn', type: 'button', onclick: () => { qaOverride = true; box.requestSubmit(); } }, 'Send anyway')));
    qaBox.hidden = false;
    return { ok: false };
  };
  // Sends the reply; if a teammate already answered since this ticket was opened, shows a warning instead.
  const sendReplyChecked = async (forced) => {
    const qa = await runQa(ta.value.trim());
    qaOverride = false;
    if (!qa.ok) return null;
    let payload = { body: ta.value.trim(), close: close.checked, seenMessageId: lastSeen, force: forced, ...(qa.checkId ? { qaCheckId: qa.checkId } : {}) };
    if (files.length) {
      payload = new FormData();
      payload.append('body', ta.value.trim()); payload.append('close', String(close.checked));
      payload.append('seenMessageId', String(lastSeen)); payload.append('force', String(forced));
      if (qa.checkId) payload.append('qaCheckId', String(qa.checkId));
      files.forEach((f) => payload.append('files', f, f.name));
    }
    try { return await api('POST', `/api/tickets/${id}/reply`, payload); } catch (x) {
      if (x.status !== 409 || x.data?.error !== 'collision') throw x;
      mount(clash, h('b', {}, `${x.data.by} already replied ${agoText(x.data.at)}.`), ' Read their reply before sending, so the customer doesn’t get two answers.',
        h('div', { class: 'row' },
          h('button', { class: 'btn', type: 'button', onclick: () => onChange() }, 'Show their reply (keeps your text)'),
          h('button', { class: 'btn', type: 'button', onclick: () => { force = true; box.requestSubmit(); } }, 'Send mine anyway')));
      clash.hidden = false;
      return null;
    } finally { force = false; }
  };
  const box = h('form', { class: 'composer', onsubmit: async (e) => {
    e.preventDefault();
    const text = ta.value.trim();
    if (!text && mode !== 'forward') return toast('Write something first.');
    send.disabled = true; sendClose.disabled = true;
    try {
      if (mode === 'note') {
        await api('POST', `/api/tickets/${id}/notes`, { body: text });
        if (close.checked) await api('PATCH', `/api/tickets/${id}`, { status: 'closed' });
      }
      else if (mode === 'forward') {
        if (!fwdTo.value.trim()) { send.disabled = false; sendClose.disabled = false; fwdTo.focus(); return toast('Type the email address to forward to.'); }
        const r = await api('POST', `/api/tickets/${id}/forward`, { to: fwdTo.value.trim(), body: text });
        toast(r.mode === 'draft' ? 'Forward saved as a draft (test mode).' : `Forwarded to ${fwdTo.value.trim()}.`);
        fwdTo.value = '';
      } else if (mode === 'email') {
        const r = await sendReplyChecked(force);
        if (!r) { send.disabled = false; sendClose.disabled = false; return; }
        files = []; drawFiles(); clash.hidden = true; qaBox.hidden = true; qaDone = null;
        toast(r.mode === 'draft' ? 'Saved as a draft (test mode).' : 'Reply sent.');
      } else if (mode === 'sms' && t.smsReady && !fromCustomer.checked) {
        await api('POST', `/api/tickets/${id}/sms`, { text });
        if (close.checked) await api('PATCH', `/api/tickets/${id}`, { status: 'closed' });
      } else {
        await api('POST', `/api/tickets/${id}/log`, { text, direction: fromCustomer.checked ? 'in' : 'out', channel: mode });
        fromCustomer.checked = false;
        if (close.checked) await api('PATCH', `/api/tickets/${id}`, { status: 'closed' });
      }
      ta.value = ''; drafts.delete(id);
      onChange();
    } catch (x) { toast(errText(x)); }
    send.disabled = false; sendClose.disabled = false;
  } });
  const customer = t.customer.name || t.customer.email || 'the customer';
  const drawTabs = () => {
    const [, icon, label] = MODES.find((m) => m[0] === mode);
    mount(viaBtn, h('span', { class: 'sr' }, 'Reply via '), icon, ' ', label, ' ▾');
    viaBtn.className = 'via m-' + mode;
    mount(menu, MODES.map(([k, ic, l]) => h('button', { class: 'via-item m-' + k, type: 'button', role: 'menuitemradio', 'aria-checked': String(k === mode), onclick: () => { mode = k; closeMenu(); drawTabs(); ta.focus(); } }, h('span', { 'aria-hidden': 'true' }, ic), l)));
    const contact = realEmail ? t.customer.email : (t.customer.email || '').replace('@phone.local', '');
    mount(toLine,
      mode === 'email' ? [h('b', {}, 'To: '), `${t.customer.name ? t.customer.name + ' ' : ''}<${t.customer.email}>`]
        : mode === 'note' ? h('span', { class: 'muted' }, 'Only your team sees this. The customer does not.')
          : mode === 'forward' ? [h('b', {}, 'To: '), fwdTo, h('span', { class: 'muted' }, 'Sends this whole conversation from the store’s email.')]
            : [h('b', {}, `${label} with: `), `${customer}${contact && contact !== customer ? ' · ' + contact : ''}`,
              h('label', { class: 'row muted' }, fromCustomer, 'this is the customer’s message'),
              h('span', { class: 'muted hint' }, mode === 'chat' && t.chatLive ? 'The customer sees this in the chat bubble on the website.' : mode === 'sms' && t.smsReady ? 'Sent as a text from the store’s number.' : `Saved on the ticket. Reply in your ${LOG[mode]} app.`)]);
    box.classList.toggle('note', mode === 'note');
    box.dataset.mode = mode;
    attach.hidden = mode !== 'email';
    fileList.hidden = mode !== 'email';
    sendClose.hidden = mode === 'forward';
    sendClose.textContent = closeLabel();
    send.textContent = sendLabel();
  };
  document.addEventListener('click', (e) => { if (!box.contains(e.target)) closeMenu(); });
  mount(box, clash, qaBox, tabs, ta, fileList, picker, h('div', { class: 'row' }, macroSel, ai, attach, h('a', { class: 'btn rd-link', href: `/reply-desk.html?ticket=${id}`, target: '_blank', rel: 'noopener', title: 'Open the Reply Desk in a new tab with this conversation' }, '✨ Reply Desk ↗'),
    h('span', { class: 'spacer' }), h('div', { class: 'send-row' }, send, sendClose)));
  // A reply written in the Reply Desk tab lands here when the agent clicks "Put in ticket".
  const takeFromDesk = (d) => {
    if (!d || d.ticketId !== id || !document.body.contains(box)) return;
    if (MODES.some((m) => m[0] === 'email')) { mode = 'email'; drawTabs(); }
    ta.value = d.text; drafts.set(id, ta.value); ta.focus(); toast('Reply from the Reply Desk added. Check it, then send.');
  };
  try { const ch = new BroadcastChannel('reply-desk'); ch.onmessage = (e) => { if (!document.body.contains(box)) { ch.close(); return; } takeFromDesk(e.data); }; } catch { /* old browser */ }
  window.addEventListener('storage', (e) => { if (e.key === 'reply-desk-insert' && e.newValue) { try { takeFromDesk(JSON.parse(e.newValue)); } catch { /* ignore */ } } });
  drawTabs();
  return box;
}

function fields(t, onChange) {
  const ro = !canWrite();
  const patch = async (body) => { try { await api('PATCH', `/api/tickets/${t.id}`, body); onChange(); } catch (x) { toast(errText(x)); } };
  const sel = (label, value, opts, key) => h('label', { class: 'field' }, label,
    h('select', { class: 'input', disabled: ro, onchange: (e) => patch({ [key]: key === 'assigneeId' ? (e.target.value ? Number(e.target.value) : null) : e.target.value }) },
      opts.map(([v, l]) => h('option', { value: v, selected: String(v) === String(value ?? '') }, l))));
  const tags = h('input', { class: 'input', value: t.tags.join(', '), disabled: ro, placeholder: 'refund, vip',
    onchange: (e) => patch({ tags: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) }) });
  return h('div', { class: 'card k-ticket' }, h('h3', {}, 'Ticket'),
    sel('Status', t.status, [['open', 'Open'], ['pending', 'Pending'], ['closed', 'Closed']], 'status'),
    sel('Priority', t.priority, [['low', 'Low'], ['normal', 'Normal'], ['high', 'High'], ['urgent', 'Urgent']], 'priority'),
    sel('Assignee', t.assignee?.id, [['', 'Unassigned'], ...S.agents.map((a) => [a.id, a.name])], 'assigneeId'),
    h('label', { class: 'field' }, 'Folder', h('select', { class: 'input', disabled: ro, 'aria-label': 'Folder',
      onchange: (e) => patch({ folderId: e.target.value ? Number(e.target.value) : null }) },
      h('option', { value: '' }, 'No folder'), S.folders.map((f) => h('option', { value: f.id, selected: t.folder?.id === f.id }, f.name)))),
    h('label', { class: 'field' }, 'Tags', tags));
}

function policyPanel(id) {
  const out = h('div', {});
  const btn = h('button', { class: 'btn', type: 'button', onclick: async () => {
    btn.disabled = true; btn.textContent = 'Checking…';
    try {
      const { facts, guidance } = await api('POST', `/api/tickets/${id}/guidance`);
      mount(out,
        facts.found ? h('dl', { class: 'facts' },
          h('dt', {}, 'Order'), h('dd', {}, `${facts.orderName} (${facts.storeName})`),
          h('dt', {}, 'Ordered'), h('dd', {}, `${when(facts.orderedAt)} · ${facts.daysSinceOrder} days ago`),
          h('dt', {}, 'Delivered'), h('dd', {}, facts.deliveredAt ? `${when(facts.deliveredAt)} · ${facts.daysSinceDelivery} days ago` : 'Not delivered yet'),
          h('dt', {}, 'Total'), h('dd', {}, `${facts.total} ${facts.currency}`),
          h('dt', {}, 'Status'), h('dd', {}, `${facts.financialStatus} · ${facts.fulfillmentStatus}${facts.refunded ? ' · refunded' : ''}`))
          : facts.lookupFailed?.length ? h('p', { class: 'error' }, `Couldn't reach Shopify for ${facts.lookupFailed.join(', ')}, so order details are not shown.`)
            : isEcom() ? h('p', { class: 'muted' }, 'No Shopify order found for this customer.') : null,
        h('p', {}, h('b', {}, guidance.policySection ? `${guidance.policySection}: ` : ''), guidance.applies),
        h('p', {}, h('b', {}, 'Recommended: '), guidance.recommendedAction),
        h('p', { class: 'conf-' + guidance.confidence }, `Confidence: ${guidance.confidence}`));
    } catch (x) { mount(out, h('p', { class: 'error' }, 'Could not check the policy right now.')); }
    btn.disabled = false; btn.textContent = 'Check again';
  } }, 'Check policy');
  return h('div', { class: 'card k-desk' }, h('h3', {}, 'Reply Desk'), h('p', { class: 'muted' }, isEcom() ? "Checks the customer's message against this store's policies, using Shopify order data." : "Checks the customer's message against this inbox's policies."), btn, out);
}

function customerPanel(t) {
  const who = t.customer.name || t.customer.email || '?';
  const initials = who.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  const box = h('div', { class: 'card k-customer' }, h('h3', {}, 'Customer'), h('div', { class: 'row' }, h('span', { class: 'avatar ' + tagColor(who) }, initials), h('b', {}, t.customer.name || 'Unknown')), h('span', { class: 'muted' }, t.customer.email || ''));
  if (!isEcom() || !t.customer.email || t.customer.email.endsWith('@phone.local')) return box;
  const orders = h('div', {}, h('p', { class: 'muted' }, 'Loading Shopify orders…'));
  box.appendChild(orders);
  api('GET', '/api/customers/orders?email=' + encodeURIComponent(t.customer.email)).then(({ results }) => {
    const ERR = { auth: 'connection key rejected', rate_limited: 'busy, try again shortly', unavailable: 'not reachable', graphql: 'lookup error' };
    mount(orders, results.length ? results.map((r) => h('div', { class: 'order' },
      h('b', {}, r.storeName),
      !r.ok ? h('p', { class: 'error' }, `Shopify ${ERR[r.error] || r.error}`)
        : !r.customer ? h('p', { class: 'muted' }, 'No customer in this store.')
          : [h('p', { class: 'muted' }, `${r.customer.numberOfOrders} orders · ${r.customer.amountSpent.amount} ${r.customer.amountSpent.currency} spent`),
            r.orders.slice(0, 5).map((o) => h('div', {},
              h('div', { class: 'row' }, h('b', {}, o.name), h('span', { class: 'spacer' }), `${o.total.amount} ${o.total.currency}`),
              h('div', { class: 'muted' }, `${when(o.createdAt)} · ${o.financialStatus} · ${o.fulfillmentStatus}`),
              o.tracking.map((tr) => (/^https:\/\//.test(tr.url || '') ? h('a', { href: tr.url, target: '_blank', rel: 'noopener' }, `Track ${tr.number}`) : h('div', {}, `Tracking ${tr.number}`))),
              o.refunds.length ? h('div', { class: 'muted' }, `Refunded ${o.refunds.map((x) => x.amount).join(', ')}`) : null))])) : h('p', { class: 'muted' }, 'No Shopify stores connected.'));
  }).catch(() => mount(orders, h('p', { class: 'error' }, 'Could not load Shopify orders.')));
  return box;
}

const kb = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const IMG = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

// Photos show as thumbnails; tiny inline images (signature logos) are hidden; other files are download chips.
function attachmentList(list = []) {
  const shown = list.filter((a) => !(a.inline && a.size < 15 * 1024));
  if (!shown.length) return null;
  return h('div', { class: 'atts' }, shown.map((a) => {
    const url = `/api/attachments/${a.id}`;
    if (a.tooLarge) return h('span', { class: 'chip muted' }, `📎 ${a.filename} (${kb(a.size)}, too large to import)`);
    if (IMG.includes(a.contentType)) return h('a', { class: 'thumb', href: url, target: '_blank', rel: 'noopener', title: a.filename }, h('img', { src: url, alt: a.filename, loading: 'lazy' }));
    return h('a', { class: 'chip', href: url, download: a.filename }, `📎 ${a.filename} (${kb(a.size)})`);
  }));
}

// ---- Collision detection: heartbeat every 5 s while a ticket is open (and at once when typing starts) ----
const drafts = new Map();
let banner = null;
let lastKey = 0;
let hb = null;
let current = null;

function showOthers(others = []) {
  if (!banner) return;
  const typing = others.filter((o) => o.typing).map((o) => o.name);
  const viewing = others.filter((o) => !o.typing).map((o) => o.name);
  const parts = [];
  if (typing.length) parts.push(`✍️ ${typing.join(', ')} ${typing.length > 1 ? 'are' : 'is'} typing a reply`);
  if (viewing.length) parts.push(`👀 ${viewing.join(', ')} ${viewing.length > 1 ? 'are' : 'is'} also viewing`);
  banner.textContent = parts.join(' · ');
  banner.hidden = !parts.length;
  banner.classList.toggle('typing', typing.length > 0);
}

async function beat(id) {
  try {
    const r = canWrite()
      ? await api('POST', `/api/tickets/${id}/presence`, { typing: Date.now() - lastKey < 8000 }, { noRedirect: true })
      : await api('GET', `/api/tickets/${id}/presence`, undefined, { noRedirect: true });
    showOthers(r.others);
  } catch { /* presence is best-effort */ }
}

function startPresence(area, id) {
  current = id;
  lastKey = 0;
  beat(id);
  hb = setInterval(() => {
    if (area.dataset.id !== String(id) || !document.body.contains(area)) return leaveTicket();
    beat(id);
  }, 5000);
}

function leaveTicket() {
  if (hb) clearInterval(hb);
  hb = null;
  if (current && canWrite()) fetch(`/api/tickets/${current}/presence`, { method: 'DELETE', credentials: 'same-origin', keepalive: true }).catch(() => {});
  current = null;
}
window.addEventListener('pagehide', leaveTicket);
window.addEventListener('hashchange', () => { if (!/^#ticket-/.test(location.hash)) leaveTicket(); });

function agoText(at) {
  const s = Math.max(0, Math.round((Date.now() - new Date(at)) / 1000));
  return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
}

// Live updates: a teammate's or customer's new message/note on the open ticket.
let onActivity = null;
window.addEventListener('desk:ticket-activity', () => onActivity?.());

// New text in the box; the email history the customer's app pasted underneath stays folded behind ···.
function messageBody(body) {
  const { main, quoted } = splitQuoted(body);
  if (!quoted) return h('div', { class: 'tx' }, linkify(main));
  const old = h('div', { class: 'tx quoted', hidden: true }, linkify(quoted));
  const btn = h('button', { class: 'q-toggle', type: 'button', 'aria-label': 'Show earlier messages', 'aria-expanded': 'false', title: 'Show earlier messages',
    onclick: () => { old.hidden = !old.hidden; btn.setAttribute('aria-expanded', String(!old.hidden)); } }, '···');
  return [h('div', { class: 'tx' }, linkify(main)), btn, old];
}
