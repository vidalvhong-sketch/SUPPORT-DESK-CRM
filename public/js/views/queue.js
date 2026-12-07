import { api } from '../api.js';
import { h, mount, ago, tagColor } from '../dom.js';
import { S, canWrite, T, isQueueRoute } from '../state.js';
import { renderTicket } from './ticket.js';
import { refreshCounts } from '../app.js';

const LABELS = { open: 'Open', mine: 'Assigned to me', unassigned: 'Unassigned', pending: 'Pending', closed: 'Closed', all: 'All tickets' };
let searchTimer;

function layout() {
  const main = document.getElementById('main');
  let q = main.querySelector('.queue');
  if (q) return { list: q.querySelector('.queue-list'), head: q.querySelector('.queue-head'), area: main.querySelector('.ticket-area') };
  const head = h('div', { class: 'queue-head' });
  const list = h('div', { class: 'queue-list' });
  q = h('section', { class: 'queue', 'aria-label': 'Tickets' }, head, list);
  const area = h('section', { class: 'ticket-area ticket' });
  mount(main, q, area);
  return { list, head, area };
}

export async function renderQueue({ keepTicket = false } = {}) {
  if (!isQueueRoute()) return; // the person has moved to another page meanwhile
  const { list, head, area } = layout();
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search #ticket, name, email, subject, message', value: S.q, 'aria-label': 'Search tickets',
    oninput: (e) => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { S.q = e.target.value; S.page = 1; renderQueue({ keepTicket: true }); }, 300); } });
  const headKey = S.folder ? 'f' + S.folder : S.view;
  const folderName = S.folder ? S.folders.find((f) => f.id === S.folder)?.name : null;
  if (!head.querySelector('input') || head.dataset.view !== headKey) {
    mount(head,
      h('div', { class: 'row' }, h('h2', {}, folderName || LABELS[S.view] || 'Tickets'), h('span', { class: 'spacer' }),
        h('button', { class: 'btn', type: 'button', onclick: () => downloadForm(area) }, 'Download'),
        canWrite() ? h('button', { class: 'btn', type: 'button', onclick: () => logForm(area) }, 'New ticket') : null),
      search);
    head.dataset.view = headKey;
  }
  const p = new URLSearchParams({ view: S.view, storeId: S.storeId, channel: S.channel, q: S.q, page: S.page });
  if (S.folder) p.set('folder', S.folder);
  let data;
  try { data = await api('GET', '/api/tickets?' + p); } catch { mount(list, h('div', { class: 'empty' }, 'Could not load tickets.')); return; }
  const rows = data.tickets.map((t) => h('button', { class: 'tk' + (t.id === S.selId ? ' on' : ''), type: 'button', onclick: () => { location.hash = '#ticket-' + t.id; } },
    h('span', { class: 'nm' }, h('i', { class: 'dot st-' + t.status, title: t.status }), t.customer.name || t.customer.email || 'Unknown'), h('span', { class: 'tr' }, h('span', { class: 'tnum' }, '#' + t.number), h('time', {}, ago(t.lastMessageAt))),
    h('span', { class: 'sb' }, t.subject), h('span', { class: 'sn' }, `${t.storeName || ''} · ${t.snippet}`),
    h('span', { class: 'tg' },
      (t.viewers || []).length ? h('span', { class: 'badge eye' + (t.viewers.some((v) => v.typing) ? ' typing' : ''), title: t.viewers.map((v) => `${v.name}${v.typing ? ' (typing)' : ''}`).join(', ') }, `${t.viewers.some((v) => v.typing) ? '✍️' : '👀'} ${t.viewers.map((v) => v.name.split(' ')[0]).join(', ')}`) : null,
      h('span', { class: 'badge ch ch-' + t.channel }, t.channel),
      ['urgent', 'high'].includes(t.priority) ? h('span', { class: 'badge ' + t.priority }, t.priority) : null,
      t.status !== 'open' ? h('span', { class: 'badge st st-' + t.status }, t.status) : null,
      t.folder ? h('span', { class: 'badge folder', 'data-color': t.folder.color }, '📁 ' + t.folder.name) : null,
      t.assignee ? h('span', { class: 'badge who' }, t.assignee.name) : null,
      t.tags.map((g) => h('span', { class: 'badge tag ' + tagColor(g) }, '#' + g)))));
  rows.forEach((r) => r.querySelectorAll('.badge.folder').forEach((b) => b.style.setProperty('--c', b.dataset.color)));
  const pages = Math.max(1, Math.ceil(data.total / 50));
  mount(list, rows.length ? rows : h('div', { class: 'empty' }, S.q ? 'No tickets match that search.' : 'Nothing here. Nice work!'),
    pages > 1 ? h('div', { class: 'pager' },
      h('button', { class: 'btn', type: 'button', disabled: S.page <= 1, onclick: () => { S.page--; renderQueue({ keepTicket: true }); } }, 'Previous'),
      h('span', { class: 'muted' }, `Page ${S.page} of ${pages}`),
      h('button', { class: 'btn', type: 'button', disabled: S.page >= pages, onclick: () => { S.page++; renderQueue({ keepTicket: true }); } }, 'Next')) : null);
  if (keepTicket && area.dataset.id === String(S.selId)) return;
  if (S.selId) renderTicket(area, S.selId, async () => { await refreshCounts(); renderQueue({ keepTicket: true }); });
  else { area.dataset.id = ''; mount(area, h('div', { class: 'empty' }, 'Pick a ticket from the queue.')); }
}

// New ticket: send a new email to a customer, or log a call, chat or SMS.
function logForm(area) {
  area.dataset.id = 'log';
  const f = {
    channel: h('select', { class: 'input' }, h('option', { value: 'email' }, 'Email (send a new email)'), h('option', { value: 'call' }, 'Call (log it)'),
      h('option', { value: 'chat' }, 'Chat (log it)'), h('option', { value: 'sms' }, 'SMS (log it)')),
    direction: h('select', { class: 'input' }, h('option', { value: 'in' }, 'Customer reached out'), h('option', { value: 'out' }, 'We reached out')),
    storeId: h('select', { class: 'input' }, S.stores.map((s) => h('option', { value: s.id }, s.name))),
    customerName: h('input', { class: 'input', required: true }),
    contact: h('input', { class: 'input' }),
    subject: h('input', { class: 'input', required: true }),
    text: h('textarea', { class: 'input', required: true, rows: '8' }),
  };
  const field = (label, el) => h('label', { class: 'field' }, h('span', {}, label), el);
  const dirField = field('Direction', f.direction);
  const contactField = field('Customer email', f.contact);
  const textField = field('Message', f.text);
  const hint = h('p', { class: 'muted' });
  const button = h('button', { class: 'btn primary', type: 'submit' });
  const sync = () => {
    const email = f.channel.value === 'email';
    dirField.hidden = email;
    contactField.firstChild.textContent = email ? 'Customer email' : 'Phone or email';
    f.contact.type = email ? 'email' : 'text';
    f.contact.required = email;
    f.contact.placeholder = email ? 'customer@example.com' : '+1 555 0100 or email';
    textField.firstChild.textContent = email ? 'Message' : 'What was said';
    f.text.placeholder = email ? 'Write the email. The store signature is added automatically.' : 'Summary or pasted transcript';
    hint.textContent = email
      ? (S.config?.sendMode === 'live' ? 'The email is sent from the store’s support address. Customer replies come back into this ticket.' : 'Test mode: the email is saved as a draft and not sent.')
      : 'This records the conversation as a ticket; nothing is sent to the customer.';
    button.textContent = email ? (S.config?.sendMode === 'live' ? 'Send email' : 'Save email draft') : 'Create ticket';
  };
  f.channel.onchange = sync;
  sync();
  const submit = async (e) => {
    e.preventDefault();
    button.disabled = true;
    try {
      const r = await api('POST', '/api/tickets', Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value])));
      await refreshCounts();
      const { toast } = await import('../state.js');
      if (f.channel.value === 'email') toast(S.config?.sendMode === 'live' ? 'Email sent.' : 'Saved as a draft (test mode).');
      location.hash = '#ticket-' + r.id;
    } catch (x) {
      const { toast, errText } = await import('../state.js');
      const MSG = { no_inbox: `This ${T().lower} has no email connected yet (Integrations).`, send_failed: 'The email could not be sent. Check the inbox connection in Integrations.' };
      toast(x.data?.field === 'contact' ? 'Enter a valid customer email address.' : MSG[x.data?.error] || errText(x));
      button.disabled = false;
    }
  };
  mount(area, h('form', { class: 'page', onsubmit: submit }, h('section', {},
    h('h2', {}, 'New ticket'),
    h('div', { class: 'grid2' }, field('Channel', f.channel), dirField, field(T().one, f.storeId), field('Customer name', f.customerName), contactField, field('Subject', f.subject)),
    textField, hint,
    h('div', { class: 'row' }, button, h('button', { class: 'btn', type: 'button', onclick: () => renderQueue() }, 'Cancel')))));
}

// Download tickets for Excel / Google Sheets: date range + the same filters as the queue (pre-filled from it).
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function downloadForm(area) {
  area.dataset.id = '';
  const today = new Date();
  const monthAgo = new Date(today); monthAgo.setDate(monthAgo.getDate() - 29);
  const field = (label, el) => h('label', { class: 'field' }, label, el);
  const f = {
    from: h('input', { class: 'input', type: 'date', value: ymd(monthAgo), max: ymd(today), required: true }),
    to: h('input', { class: 'input', type: 'date', value: ymd(today), max: ymd(today), required: true }),
    dateField: h('select', { class: 'input' }, [['created', 'Created'], ['activity', 'Last activity'], ['closed', 'Closed']].map(([v, l]) => h('option', { value: v }, l))),
    view: h('select', { class: 'input' }, [['all', 'All statuses'], ['open', 'Open'], ['pending', 'Pending'], ['closed', 'Closed'], ['mine', 'Assigned to me'], ['unassigned', 'Unassigned']]
      .map(([v, l]) => h('option', { value: v, selected: v === (S.view === 'open' ? 'all' : S.view) }, l))),
    storeId: h('select', { class: 'input' }, h('option', { value: '' }, T().all), S.stores.map((st) => h('option', { value: st.id, selected: String(st.id) === String(S.storeId) }, st.name))),
    channel: h('select', { class: 'input' }, [['', 'All channels'], ['email', 'Email'], ['call', 'Call'], ['chat', 'Chat'], ['sms', 'SMS']].map(([v, l]) => h('option', { value: v, selected: v === S.channel }, l))),
    q: h('input', { class: 'input', type: 'search', value: S.q || '', placeholder: 'Optional: name, email, subject, words' }),
  };
  const quick = (days) => () => { const d = new Date(); d.setDate(d.getDate() - days + 1); f.from.value = ymd(d); f.to.value = ymd(new Date()); };
  const err = h('p', { class: 'error', hidden: true });
  mount(area, h('form', { class: 'page download', onsubmit: (e) => {
    e.preventDefault();
    if (f.from.value > f.to.value) { err.textContent = 'The "From" date must be before the "To" date.'; err.hidden = false; return; }
    if ((Date.parse(f.to.value) - Date.parse(f.from.value)) / 86400000 > 366) { err.textContent = 'Download up to one year at a time.'; err.hidden = false; return; }
    err.hidden = true;
    const p = new URLSearchParams({ from: f.from.value, to: f.to.value, dateField: f.dateField.value, view: f.view.value, storeId: f.storeId.value, channel: f.channel.value, q: f.q.value,
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' });
    const a = h('a', { href: '/api/tickets/export.csv?' + p, download: `tickets_${f.from.value}_to_${f.to.value}.csv` });
    document.body.append(a); a.click(); a.remove();
  } },
  h('h2', {}, 'Download tickets'),
  h('p', { class: 'muted' }, 'Downloads a .csv file that opens in Excel and Google Sheets (File → Import in Sheets). Times are in your time zone.'),
  h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: quick(7) }, 'Last 7 days'), h('button', { class: 'btn', type: 'button', onclick: quick(30) }, 'Last 30 days'),
    h('button', { class: 'btn', type: 'button', onclick: () => { const d = new Date(); f.from.value = ymd(new Date(d.getFullYear(), d.getMonth(), 1)); f.to.value = ymd(d); } }, 'This month')),
  h('div', { class: 'grid2' }, field('From', f.from), field('To', f.to), field('Date to filter by', f.dateField), field('Status', f.view),
    field(T().one, f.storeId), field('Channel', f.channel)),
  field('Search (optional)', f.q),
  err,
  h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'submit' }, 'Download spreadsheet'),
    h('button', { class: 'btn', type: 'button', onclick: () => { location.hash = '#queue'; renderQueue(); } }, 'Cancel'))));
}
