import { api } from '../api.js';
import { h, mount } from '../dom.js';
import { applyPrefs } from '../prefs.js';
import { S, toast, errText, isAdmin, T } from '../state.js';

// Access levels. Stored names stay admin / agent / observer; observer is shown as "View only".
const ROLE_OPTIONS = [['admin', 'Admin'], ['agent', 'Agent'], ['manager', 'Store manager'], ['chargeback', 'Chargeback team'], ['observer', 'View only']];
const ROLE_HELP = 'Admin: everything, including settings, stores, inboxes, users and reports. Agent: answers emails, logs calls, chats and texts, notes, assigns and closes tickets; cannot change settings. Chargeback team: reads tickets and updates only the chargeback part (status, amount, deadline, chargeback notes); cannot reply to customers or change settings. Store manager: reads every ticket and the reports, and approves or declines refunds agents ask about (Approvals page); cannot reply or change settings. View only: reads every ticket, chargebacks and the reports; cannot reply or change anything.';
import { reloadBasics, refreshCounts } from '../app.js';
import { notificationsOn, enableNotifications, disableNotifications } from '../live.js';

const DEFAULT_SECTIONS = ['Refunds', 'Shipping', 'Subscriptions', 'Exchanges'];
const field = (label, el) => h('label', { class: 'field' }, label, el);

export function renderSettings() {
  const page = h('div', { class: 'page' }, display(), isAdmin() ? [branding(), users(), folders(), macros(), policies()] : null);
  mount(document.getElementById('main'), page);
}

function display() {
  const choice = (name, opts, cur) => h('div', { class: 'choice', role: 'radiogroup' }, opts.map(([v, l]) =>
    h('label', {}, h('input', { type: 'radio', name, value: v, checked: v === cur, onchange: save }), l)));
  async function save() {
    const theme = document.querySelector('input[name=theme]:checked')?.value;
    const textSize = document.querySelector('input[name=text]:checked')?.value;
    try { const r = await api('PUT', '/api/me/prefs', { theme, textSize }); S.me.theme = r.theme; S.me.textSize = r.textSize; applyPrefs(r); }
    catch (x) { toast(errText(x)); }
  }
  return h('section', {}, h('h2', {}, 'My display'),
    h('div', { class: 'field', role: 'group', 'aria-label': 'Theme' }, h('span', {}, 'Theme'), choice('theme', [['light', 'Light'], ['dark', 'Dark'], ['coffee', 'Coffee']], S.me.theme)),
    h('div', { class: 'field', role: 'group', 'aria-label': 'Text size' }, h('span', {}, 'Text size'), choice('text', [['small', 'Small'], ['normal', 'Normal'], ['large', 'Large']], S.me.textSize)),
    notifyControl());
}

function notifyControl() {
  const status = h('span', { class: 'muted' });
  const btn = h('button', { class: 'btn', type: 'button' });
  const draw = () => {
    const on = notificationsOn();
    const blocked = typeof Notification !== 'undefined' && Notification.permission === 'denied';
    status.textContent = typeof Notification === 'undefined' ? 'This browser does not support notifications.'
      : blocked ? 'Blocked in this browser. Allow notifications for this site in the browser settings.'
        : on ? 'On: you get a pop-up for new tickets, customer replies and tickets assigned to you while this tab is in the background.' : 'Off';
    btn.textContent = on ? 'Turn off' : 'Turn on desktop notifications';
    btn.hidden = typeof Notification === 'undefined' || blocked;
  };
  btn.onclick = async () => { if (notificationsOn()) disableNotifications(); else { const p = await enableNotifications(); if (p === 'granted') toast('Notifications are on.'); } draw(); };
  draw();
  return h('div', { class: 'field', role: 'group', 'aria-label': 'Notifications' }, h('span', {}, 'Desktop notifications'), h('div', { class: 'row' }, btn, status));
}

function branding() {
  const name = h('input', { class: 'input', value: S.branding.companyName, maxlength: '80', required: true });
  const accent = h('input', { class: 'input', type: 'color', value: S.branding.accent });
  const logo = h('input', { class: 'input', type: 'file', accept: 'image/png,image/jpeg,image/webp' });
  const bg = h('input', { class: 'input', type: 'file', accept: 'image/png,image/jpeg,image/webp' });
  const kind = h('select', { class: 'input' },
    h('option', { value: 'ecommerce', selected: S.branding.businessType !== 'general' }, 'E-commerce (stores + Shopify)'),
    h('option', { value: 'general', selected: S.branding.businessType === 'general' }, 'General business (inboxes only, no Shopify)'));
  const qa = h('input', { type: 'checkbox', checked: S.branding.replyQa !== false });
  const csat = h('input', { type: 'checkbox', checked: !!S.branding.csatEnabled });
  const twoFa = h('input', { type: 'checkbox', checked: !!S.branding.requireTwoFactor });
  const csatDelay = h('select', { class: 'input' }, [[0, 'right after closing'], [60, '1 hour after closing'], [240, '4 hours after closing'], [1440, '1 day after closing']].map(([v, l]) => h('option', { value: v, selected: Number(S.branding.csatDelayMinutes ?? 60) === v }, l)));
  const submit = async (e) => {
    e.preventDefault();
    const fd = new FormData();
    fd.append('replyQa', String(qa.checked)); fd.append('csatEnabled', String(csat.checked)); fd.append('csatDelayMinutes', csatDelay.value); fd.append('requireTwoFactor', String(twoFa.checked));
    fd.append('companyName', name.value); fd.append('accent', accent.value.toUpperCase()); fd.append('businessType', kind.value);
    if (logo.files[0]) fd.append('logo', logo.files[0]);
    if (bg.files[0]) fd.append('background', bg.files[0]);
    const changedKind = kind.value !== (S.branding.businessType || 'ecommerce');
    try { await api('PUT', '/api/branding', fd); if (changedKind) { location.reload(); return; } await reloadBasics(); toast('Branding saved.'); }
    catch (x) { toast(x.data?.field === 'logo' || x.data?.field === 'background' ? 'Images must be PNG, JPG or WebP (logo up to 2 MB, background up to 5 MB).' : errText(x)); }
  };
  return h('form', { onsubmit: submit }, h('section', {}, h('h2', {}, 'Company branding'),
    h('div', { class: 'grid2' }, field('Company name', name), field('Business type', kind), field('Accent colour', accent), field('Logo', logo), field('Background picture', bg)),
    h('label', { class: 'row' }, qa, 'Check every reply with AI before it is sent (policy, order facts, tone)'),
    h('label', { class: 'row' }, csat, 'Email customers a 1–5 satisfaction survey when an email ticket is closed (live mode only)'),
    field('Send the survey', csatDelay),
    h('label', { class: 'row' }, twoFa, 'Also require an authenticator code (Google Authenticator) after Google sign-in'),
    h('div', {}, h('button', { class: 'btn primary', type: 'submit' }, 'Save branding'))));
}

function users() {
  const sec = h('section', {}, h('h2', {}, 'People'), h('p', { class: 'muted' }, 'Only approved emails can sign in. Everyone sets up an authenticator app on first sign-in.'), h('p', { class: 'muted' }, ROLE_HELP));
  const table = h('div', {});
  const draw = async () => {
    const { users: list } = await api('GET', '/api/users');
    const roleSel = (u) => h('select', { class: 'input', onchange: (e) => upd(u.id, { role: e.target.value }) },
      ROLE_OPTIONS.map(([v, l]) => h('option', { value: v, selected: v === u.role }, l)));
    const upd = async (id, body) => { try { await api('PATCH', `/api/users/${id}`, body); await reloadBasics(); draw(); } catch (x) { toast(errText(x)); draw(); } };
    mount(table, h('table', { class: 'list' }, h('thead', {}, h('tr', {}, h('th', {}, 'Email'), h('th', {}, 'Name'), h('th', {}, 'Role'), h('th', {}, 'Access'), h('th', {}, '2FA'))),
      h('tbody', {}, list.map((u) => h('tr', {}, h('td', {}, u.email), h('td', {}, u.name), h('td', {}, roleSel(u)),
        h('td', {}, h('button', { class: 'btn', type: 'button', onclick: () => upd(u.id, { approved: !u.approved }) }, u.approved ? 'Approved · remove' : 'Removed · approve')),
        h('td', {}, u.twoFactorEnabled ? 'On' : 'Not yet'))))));
  };
  const email = h('input', { class: 'input', type: 'email', required: true, placeholder: 'name@gmail.com' });
  const name = h('input', { class: 'input', placeholder: 'Name' });
  const role = h('select', { class: 'input' }, ROLE_OPTIONS.filter(([v]) => v === 'agent').concat(ROLE_OPTIONS.filter(([v]) => v !== 'agent')).map(([v, l]) => h('option', { value: v }, l)));
  const add = h('form', { class: 'row', onsubmit: async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/users', { email: email.value, name: name.value, role: role.value, approved: true }); email.value = ''; name.value = ''; await reloadBasics(); draw(); }
    catch (x) { toast(errText(x)); }
  } }, email, name, role, h('button', { class: 'btn primary', type: 'submit' }, 'Add person'));
  sec.append(table, add);
  draw();
  return sec;
}

function folders() {
  const sec = h('section', {}, h('h2', {}, 'Folders'), h('p', { class: 'muted' }, 'Agents move tickets into folders from the Ticket panel. Tickets in a folder marked "hide from inbox" (like Spam) only show inside that folder.'));
  const list = h('div', {});
  const save = async (f, body) => { try { await api('PATCH', `/api/folders/${f.id}`, body); await reloadBasics(); await refreshCounts(); draw(); } catch (x) { toast(x.data?.error === 'exists' ? 'A folder with that name already exists.' : errText(x)); } };
  const draw = () => mount(list, h('table', { class: 'list' }, h('tbody', {}, S.folders.map((f) => h('tr', {},
    h('td', {}, h('input', { class: 'input', value: f.name, 'aria-label': `Rename ${f.name}`, onchange: (e) => save(f, { name: e.target.value }) })),
    h('td', {}, h('input', { class: 'input', type: 'color', value: f.color, 'aria-label': `${f.name} colour`, onchange: (e) => save(f, { color: e.target.value }) })),
    h('td', {}, h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: f.hideFromInbox, onchange: (e) => save(f, { hideFromInbox: e.target.checked }) }), 'hide from inbox')),
    h('td', {}, h('button', { class: 'btn', type: 'button', onclick: async (e) => {
      if (e.target.dataset.sure !== '1') { e.target.dataset.sure = '1'; e.target.textContent = 'Click again to delete'; return; }
      try { await api('DELETE', `/api/folders/${f.id}`); await reloadBasics(); await refreshCounts(); draw(); toast('Folder deleted. Its tickets are back in the inbox.'); } catch (x) { toast(errText(x)); }
    } }, 'Delete')))))));
  const name = h('input', { class: 'input', required: true, maxlength: '40', placeholder: 'e.g. Wholesale, Influencers, Legal', 'aria-label': 'Folder name' });
  const color = h('input', { class: 'input', type: 'color', value: '#2F6FED', 'aria-label': 'New folder colour' });
  const hide = h('input', { type: 'checkbox' });
  const add = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/folders', { name: name.value, color: color.value, hideFromInbox: hide.checked }); name.value = ''; hide.checked = false; await reloadBasics(); await refreshCounts(); draw(); toast('Folder added.'); }
    catch (x) { toast(x.data?.error === 'exists' ? 'A folder with that name already exists.' : errText(x)); }
  } }, h('div', { class: 'grid2' }, field('Name', name), field('Colour', color)), h('label', { class: 'row' }, hide, 'Hide its tickets from the inbox (like Spam)'),
  h('button', { class: 'btn primary', type: 'submit' }, 'Add folder'));
  sec.append(list, add);
  draw();
  return sec;
}

function macros() {
  const sec = h('section', {}, h('h2', {}, 'Macros'), h('p', { class: 'muted' }, 'Use {{first_name}} and {{agent}} as placeholders.'));
  const list = h('div', {});
  const draw = async () => {
    const { macros: ms } = await api('GET', '/api/macros');
    const storeName = (id) => S.stores.find((s) => s.id === id)?.name || T().all;
    mount(list, ms.length ? h('table', { class: 'list' }, h('tbody', {}, ms.map((m) => h('tr', {}, h('td', {}, h('b', {}, m.name), h('div', { class: 'muted' }, m.body.slice(0, 140))), h('td', {}, storeName(m.storeId)),
      h('td', {}, h('button', { class: 'btn', type: 'button', onclick: async () => { await api('DELETE', `/api/macros/${m.id}`); draw(); } }, 'Delete')))))) : h('p', { class: 'muted' }, 'No macros yet.'));
  };
  const name = h('input', { class: 'input', required: true, placeholder: 'Macro name' });
  const store = h('select', { class: 'input' }, h('option', { value: '' }, T().all), S.stores.map((s) => h('option', { value: s.id }, s.name)));
  const body = h('textarea', { class: 'input', required: true, placeholder: 'Hi {{first_name}},\n\n…\n\n{{agent}}' });
  const add = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/macros', { name: name.value, body: body.value, storeId: store.value ? Number(store.value) : null }); name.value = ''; body.value = ''; draw(); }
    catch (x) { toast(errText(x)); }
  } }, h('div', { class: 'grid2' }, field('Name', name), field(T().one, store)), field('Text', body), h('button', { class: 'btn primary', type: 'submit' }, 'Add macro'));
  sec.append(list, add);
  draw();
  return sec;
}

function policies() {
  const sec = h('section', {}, h('h2', {}, `${T().one} policies`), h('p', { class: 'muted' }, 'The Reply Desk checks customer messages and AI drafts against these rules.'));
  if (!S.stores.length) { sec.append(h('p', { class: 'muted' }, `Add ${T().lower === 'store' ? 'a store' : 'an inbox'} on the Integrations page first.`)); return sec; }
  const store = h('select', { class: 'input', onchange: () => load() }, S.stores.map((s) => h('option', { value: s.id }, s.name)));
  const box = h('div', { class: 'grid2' });
  let rows = [];
  const draw = () => mount(box, rows.map((r, i) => h('div', { class: 'card' },
    h('input', { class: 'input', value: r.section, 'aria-label': 'Section name', oninput: (e) => { rows[i].section = e.target.value; } }),
    h('textarea', { class: 'input', value: r.body, 'aria-label': r.section + ' policy', oninput: (e) => { rows[i].body = e.target.value; } }))));
  const load = async () => {
    const { sections } = await api('GET', `/api/stores/${store.value}/policies`);
    const names = sections.map((s) => s.section);
    rows = [...sections.map((s) => ({ ...s })), ...DEFAULT_SECTIONS.filter((n) => !names.includes(n)).map((n) => ({ section: n, body: '' }))];
    draw();
  };
  const save = async () => {
    try { await api('PUT', `/api/stores/${store.value}/policies`, { sections: rows.filter((r) => r.section.trim() && r.body.trim()) }); toast('Policies saved.'); load(); }
    catch (x) { toast(errText(x)); }
  };
  sec.append(field(T().one, store), box, h('div', { class: 'row' },
    h('button', { class: 'btn', type: 'button', onclick: () => { rows.push({ section: 'New section', body: '' }); draw(); } }, 'Add section'),
    h('button', { class: 'btn primary', type: 'button', onclick: save }, 'Save policies')));
  load();
  return sec;
}
