// Virtuality CRM Reply Desk: writes a reply from the whole ticket conversation, the store's policies, the team's saved rules
// and past replies. Opened from a ticket (prefilled) or on its own (paste a customer message).
import { api } from './api.js';
import { h, mount } from './dom.js';
import { applyPrefs, applyBranding } from './prefs.js';

const $ = (id) => document.getElementById(id);
let toastT;
const toast = (m) => { const t = $('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3500); };
const errText = (x) => ({ ai_not_configured: 'The AI is not switched on yet: an admin must add ANTHROPIC_API_KEY in the hosting settings.', ai_failed: 'The AI could not write a reply right now. Try again in a minute.', forbidden: 'Your access level cannot do this.' }[x?.data?.error] || 'Something went wrong. Try again.');

const KINDS = [['email', 'Email'], ['chat', 'Chat / SMS'], ['igdm', 'Instagram DM'], ['igcomment', 'Instagram comment']];
const LENGTHS = [['short', 'Short'], ['normal', 'Normal'], ['detailed', 'Detailed']];

async function boot() {
  let me;
  try { me = await api('GET', '/auth/me'); } catch { return; }
  if (!me.twoFactorOk) { location.href = '/login.html'; return; }
  applyPrefs(me);
  const branding = await api('GET', '/api/branding');
  applyBranding(branding);
  $('me-name').textContent = me.name || me.email;
  const team = ['admin', 'agent'].includes(me.role);
  const admin = me.role === 'admin';
  const stores = (await api('GET', '/api/stores')).stores;
  const ticketId = Number(new URLSearchParams(location.search).get('ticket')) || null;
  let ctx = null;
  if (ticketId) { try { ctx = await api('GET', `/api/reply-desk/context?ticketId=${ticketId}`); } catch { toast('Could not load that ticket.'); } }
  if (ctx) document.title = `#${ctx.ticket.number} · Reply Desk`;

  const opt = { kind: ctx && ['chat', 'sms'].includes(ctx.ticket.channel) ? 'chat' : 'email', length: 'normal' };
  let storeId = ctx?.ticket.storeId || stores[0]?.id || null;

  // ---- inputs ----
  const inq = h('textarea', { class: 'input rd-ta', id: 'inq', 'aria-label': 'Customer message', placeholder: 'Paste the customer’s message or email here.' });
  inq.value = ctx?.customerMessage || '';
  const prev = h('textarea', { class: 'input rd-ta small', 'aria-label': 'Our previous reply', placeholder: 'The last reply we sent this customer, so the new reply follows on from it.' });
  prev.value = ctx?.previousReply || '';
  const note = h('textarea', { class: 'input rd-ta small', 'aria-label': 'Your note or instructions', placeholder: 'e.g. Offer a free replacement and ship it today.' });
  const nm = h('input', { class: 'input', 'aria-label': 'Customer name', placeholder: 'e.g. Samantha', value: ctx?.customerName || '' });
  const storeSel = h('select', { class: 'input', 'aria-label': 'Store', disabled: !!ctx, onchange: () => { storeId = Number(storeSel.value) || null; loadSide(); } },
    stores.map((s) => h('option', { value: s.id, selected: s.id === storeId }, s.name)));
  const chips = (list, key) => {
    const box = h('div', { class: 'rd-chips', role: 'group' });
    const draw = () => mount(box, list.map(([k, l]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(opt[key] === k), onclick: () => { opt[key] = k; draw(); } }, l)));
    draw(); return box;
  };
  const noteToRule = h('button', { class: 'btn ghost small', type: 'button', hidden: !team, onclick: async () => {
    if (!note.value.trim()) return toast('Write the note first.');
    try { await api('POST', '/api/reply-desk/rules', { storeId, text: note.value.trim() }); toast('Saved as a rule for every reply.'); loadSide(); } catch (x) { toast(errText(x)); }
  } }, '+ Save this note as a rule for every reply');

  const thread = ctx?.thread?.length ? h('details', { class: 'rd-thread' }, h('summary', {}, `Conversation so far (${ctx.thread.length} message${ctx.thread.length === 1 ? '' : 's'}) — the reply uses all of it`),
    ctx.thread.map((m) => h('div', { class: 'rd-tm ' + m.direction }, h('b', {}, m.who), h('span', { class: 'muted' }, ' · ' + new Date(m.at).toLocaleString()), h('div', { class: 'tx' }, m.body)))) : null;

  const go = h('button', { class: 'btn primary', type: 'button', disabled: !team, onclick: () => generate() }, 'Generate reply');
  const next = h('button', { class: 'btn', type: 'button', onclick: () => { if (ctx) { location.href = '/reply-desk.html'; return; } inq.value = ''; prev.value = ''; note.value = ''; nm.value = ''; reply.textContent = ''; ck.hidden = true; setOut(false); } }, 'Next customer');

  // ---- output ----
  const reply = h('div', { class: 'rd-reply', role: 'textbox', 'aria-multiline': 'true', contenteditable: 'true', spellcheck: 'true', 'aria-label': 'Generated reply, editable' });
  const st = h('div', { class: 'rd-status', role: 'status' });
  const ckl = h('ul', {});
  const ck = h('div', { class: 'rd-checks', hidden: true }, h('h3', {}, 'Check before sending'), ckl);
  const again = h('button', { class: 'btn', type: 'button', disabled: true, onclick: () => generate() }, 'Try again');
  const cp = h('button', { class: 'btn', type: 'button', disabled: true, onclick: async () => { try { await navigator.clipboard.writeText(reply.innerText.trim()); toast('Reply copied.'); } catch { toast('Select the text and copy it.'); } } }, 'Copy reply');
  const toTicket = ctx ? h('button', { class: 'btn primary', type: 'button', disabled: true, onclick: () => {
    const text = reply.innerText.trim();
    try { new BroadcastChannel('reply-desk').postMessage({ ticketId: ctx.ticket.id, text }); } catch { /* old browser */ }
    try { localStorage.setItem('reply-desk-insert', JSON.stringify({ ticketId: ctx.ticket.id, text, at: Date.now() })); } catch { /* storage off */ }
    toast(`Put in ticket #${ctx.ticket.number}’s reply box. Check it there, then send.`);
  } }, `Put in ticket #${ctx.ticket.number}`) : null;
  const keep = h('button', { class: 'btn', type: 'button', disabled: true, hidden: !team, title: 'Future replies will follow this style', onclick: async () => {
    try { await api('POST', '/api/reply-desk/examples', { storeId, customer: inq.value.trim(), reply: reply.innerText.trim() }); toast('Saved. Future replies will follow this style.'); loadSide(); } catch (x) { toast(errText(x)); }
  } }, 'Save to past replies');
  const setOut = (on) => { [again, cp, keep, toTicket].forEach((b) => { if (b) b.disabled = !on; }); };

  async function generate() {
    if (!inq.value.trim()) { st.textContent = 'Paste the customer’s message first.'; st.classList.add('err'); inq.focus(); return; }
    go.disabled = true; go.textContent = 'Writing…'; setOut(false); ck.hidden = true; st.textContent = ''; st.classList.remove('err');
    reply.textContent = 'Thinking…';
    try {
      const r = await api('POST', '/api/reply-desk/generate', { ticketId: ctx?.ticket.id, storeId, message: inq.value, previous: prev.value, note: note.value, name: nm.value, kind: opt.kind, length: opt.length });
      reply.textContent = r.reply;
      mount(ckl, r.checks.map((c) => h('li', {}, c)));
      ck.hidden = !r.checks.length;
      setOut(true);
    } catch (x) { reply.textContent = ''; st.textContent = errText(x); st.classList.add('err'); }
    go.disabled = false; go.textContent = 'Generate reply';
  }

  // ---- side: policies, saved rules, past replies ----
  const polBox = h('div', {}); const rulesBox = h('div', {}); const pastInfo = h('p', { class: 'muted' });
  const polForm = h('form', { class: 'rd-polform', hidden: true, onsubmit: async (e) => {
    e.preventDefault();
    try { await api('POST', `/api/stores/${storeId}/policies/section`, { section: polName.value, body: polBody.value }); toast('Policy saved.'); polName.value = ''; polBody.value = ''; polForm.hidden = true; loadSide(); } catch (x) { toast(errText(x)); }
  } });
  const polName = h('input', { class: 'input', required: true, maxlength: '80', placeholder: 'Section, e.g. Shipping, Refunds, Returns', 'aria-label': 'Policy section name' });
  const polBody = h('textarea', { class: 'input', required: true, placeholder: 'Write the exact rule: days, conditions, exceptions.', 'aria-label': 'Policy text' });
  mount(polForm, polName, polBody, h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'submit' }, 'Save policy'), h('button', { class: 'btn', type: 'button', onclick: () => { polForm.hidden = true; } }, 'Cancel')),
    h('p', { class: 'muted' }, 'A section with the same name is updated instead of added twice.'));
  const addPol = h('button', { class: 'btn', type: 'button', onclick: () => { polForm.hidden = false; polName.focus(); } }, '+ Add store policy');
  const ruleIn = h('input', { class: 'input', placeholder: 'e.g. Always offer a replacement before a refund.', 'aria-label': 'New rule' });
  const ruleScope = h('select', { class: 'input', 'aria-label': 'Rule applies to' }, h('option', { value: 'store' }, 'This store'), h('option', { value: 'all' }, 'All stores'));
  const ruleForm = h('form', { class: 'rd-ruleform', hidden: !team, onsubmit: async (e) => {
    e.preventDefault();
    if (!ruleIn.value.trim()) return;
    try { await api('POST', '/api/reply-desk/rules', { storeId: ruleScope.value === 'all' ? null : storeId, text: ruleIn.value }); ruleIn.value = ''; loadSide(); } catch (x) { toast(errText(x)); }
  } }, ruleIn, ruleScope, h('button', { class: 'btn', type: 'submit' }, 'Add rule'));

  async function loadSide() {
    if (!storeId) { mount(polBox, h('p', { class: 'muted' }, 'Add a store on the Integrations page first.')); return; }
    const [{ sections }, { rules }, { count }] = await Promise.all([api('GET', `/api/stores/${storeId}/policies`), api('GET', `/api/reply-desk/rules?storeId=${storeId}`), api('GET', `/api/reply-desk/examples?storeId=${storeId}`)]);
    mount(polBox, sections.length ? sections.map((s) => h('details', { class: 'rd-pol' }, h('summary', {}, s.section), h('div', { class: 'tx' }, s.body))) : h('p', { class: 'muted' }, 'No policies for this store yet. The reply will not promise refunds, replacements or discounts.'));
    mount(rulesBox, rules.length ? h('ul', { class: 'rd-rules' }, rules.map((r) => h('li', {}, h('span', {}, r.text), h('span', { class: 'muted' }, r.storeId ? '' : ' · all stores'),
      team ? h('button', { class: 'x', type: 'button', 'aria-label': 'Delete rule', title: 'Delete rule', onclick: async () => { await api('DELETE', `/api/reply-desk/rules/${r.id}`); loadSide(); } }, '×') : null))) : h('p', { class: 'muted' }, 'No saved rules yet.'));
    pastInfo.textContent = count ? `${count} saved past repl${count === 1 ? 'y' : 'ies'}: new replies follow their style.` : 'No past replies saved yet. Save good replies so new ones follow your style.';
  }

  const ticketBar = ctx ? h('div', { class: 'rd-ticket' }, h('span', { class: 'tnum' }, '#' + ctx.ticket.number), h('b', {}, ctx.ticket.subject), h('span', { class: 'muted' }, ` · ${ctx.ticket.storeName || ''}`),
    h('a', { class: 'btn ghost small', href: `/#ticket-${ctx.ticket.id}` }, 'Open ticket')) : null;
  const aiOff = ctx && ctx.aiReady === false ? h('div', { class: 'banner warn' }, 'The AI is not switched on yet: an admin must add ANTHROPIC_API_KEY in the hosting settings. Everything else on this page works.') : null;

  mount($('rd'),
    aiOff, ticketBar,
    h('div', { class: 'rd-grid' },
      h('section', { class: 'card rd-in', 'aria-labelledby': 'inT' },
        h('h2', { id: 'inT' }, 'Customer message'),
        thread, inq,
        h('label', { class: 'field' }, 'Our previous reply (optional)', prev),
        h('label', { class: 'field' }, 'Your note or boss’s instructions (optional, for this reply only)', note), noteToRule,
        h('div', { class: 'grid2' }, h('label', { class: 'field' }, 'Customer name', nm), h('label', { class: 'field' }, 'Store', storeSel)),
        h('div', { class: 'field' }, h('span', {}, 'Reply type'), chips(KINDS, 'kind')),
        h('div', { class: 'field' }, h('span', {}, 'Length'), chips(LENGTHS, 'length')),
        h('div', { class: 'row' }, go, next),
        team ? null : h('p', { class: 'muted' }, 'Your access level can read this page but not generate replies.')),
      h('section', { class: 'card rd-out', 'aria-labelledby': 'outT' },
        h('div', { class: 'row' }, h('h2', { id: 'outT' }, 'Your reply'), h('span', { class: 'spacer' }), again, cp, keep),
        reply, st, toTicket ? h('div', { class: 'row' }, toTicket) : null, ck)),
    h('div', { class: 'rd-grid' },
      h('section', { class: 'card', 'aria-labelledby': 'pT' }, h('div', { class: 'row' }, h('h2', { id: 'pT' }, 'Store policies'), h('span', { class: 'spacer' }), admin ? addPol : null),
        admin ? polForm : h('p', { class: 'muted' }, 'Only admins can add or change policies.'), polBox),
      h('section', { class: 'card', 'aria-labelledby': 'rT' }, h('h2', { id: 'rT' }, 'Saved rules'), h('p', { class: 'muted' }, 'Standing instructions applied to every reply (newest first).'), ruleForm, rulesBox,
        h('h3', {}, 'Past replies'), pastInfo)));
  loadSide();
}

boot();
