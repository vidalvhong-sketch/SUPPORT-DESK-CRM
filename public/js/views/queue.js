import { api } from '../api.js';
import { h, mount, ago } from '../dom.js';
import { S, canWrite, T } from '../state.js';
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
  const { list, head, area } = layout();
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search name, email, subject, message', value: S.q, 'aria-label': 'Search tickets',
    oninput: (e) => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { S.q = e.target.value; S.page = 1; renderQueue({ keepTicket: true }); }, 300); } });
  const exportUrl = '/api/tickets/export.csv?' + new URLSearchParams({ view: S.view, storeId: S.storeId, channel: S.channel, q: S.q });
  if (!head.querySelector('input') || head.dataset.view !== S.view) {
    mount(head,
      h('div', { class: 'row' }, h('h2', {}, LABELS[S.view] || 'Tickets'), h('span', { class: 'spacer' }),
        h('a', { class: 'btn', href: exportUrl, download: 'tickets.csv' }, 'CSV'),
        canWrite() ? h('button', { class: 'btn', type: 'button', onclick: () => logForm(area) }, 'Log call, chat, SMS') : null),
      search);
    head.dataset.view = S.view;
  } else {
    head.querySelector('a.btn').setAttribute('href', exportUrl);
  }
  const p = new URLSearchParams({ view: S.view, storeId: S.storeId, channel: S.channel, q: S.q, page: S.page });
  let data;
  try { data = await api('GET', '/api/tickets?' + p); } catch { mount(list, h('div', { class: 'empty' }, 'Could not load tickets.')); return; }
  const rows = data.tickets.map((t) => h('button', { class: 'tk' + (t.id === S.selId ? ' on' : ''), type: 'button', onclick: () => { location.hash = '#ticket-' + t.id; } },
    h('span', { class: 'nm' }, t.customer.name || t.customer.email || 'Unknown'), h('time', {}, ago(t.lastMessageAt)),
    h('span', { class: 'sb' }, t.subject), h('span', { class: 'sn' }, `${t.storeName || ''} · ${t.snippet}`),
    h('span', { class: 'tg' },
      (t.viewers || []).length ? h('span', { class: 'badge eye' + (t.viewers.some((v) => v.typing) ? ' typing' : ''), title: t.viewers.map((v) => `${v.name}${v.typing ? ' (typing)' : ''}`).join(', ') }, `${t.viewers.some((v) => v.typing) ? '✍️' : '👀'} ${t.viewers.map((v) => v.name.split(' ')[0]).join(', ')}`) : null,
      t.channel !== 'email' ? h('span', { class: 'badge' }, t.channel) : null,
      ['urgent', 'high'].includes(t.priority) ? h('span', { class: 'badge ' + t.priority }, t.priority) : null,
      t.status !== 'open' ? h('span', { class: 'badge' }, t.status) : null,
      t.assignee ? h('span', { class: 'badge' }, t.assignee.name) : null,
      t.tags.map((g) => h('span', { class: 'badge' }, '#' + g)))));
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

function logForm(area) {
  area.dataset.id = 'log';
  const f = {
    channel: h('select', { class: 'input' }, h('option', { value: 'call' }, 'Call'), h('option', { value: 'chat' }, 'Chat'), h('option', { value: 'sms' }, 'SMS')),
    direction: h('select', { class: 'input' }, h('option', { value: 'in' }, 'Customer reached out'), h('option', { value: 'out' }, 'We reached out')),
    storeId: h('select', { class: 'input' }, S.stores.map((s) => h('option', { value: s.id }, s.name))),
    customerName: h('input', { class: 'input', required: true }),
    contact: h('input', { class: 'input', placeholder: 'Phone or email' }),
    subject: h('input', { class: 'input', required: true }),
    text: h('textarea', { class: 'input', required: true, placeholder: 'Summary or pasted transcript' }),
  };
  const submit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('POST', '/api/tickets', Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value])));
      await refreshCounts();
      location.hash = '#ticket-' + r.id;
    } catch (x) { const { toast, errText } = await import('../state.js'); toast(errText(x)); }
  };
  const field = (label, el) => h('label', { class: 'field' }, label, el);
  mount(area, h('form', { class: 'page', onsubmit: submit }, h('section', {},
    h('h2', {}, 'Log a call, chat or SMS'),
    h('div', { class: 'grid2' }, field('Channel', f.channel), field('Direction', f.direction), field(T().one, f.storeId), field('Customer name', f.customerName), field('Phone or email', f.contact), field('Subject', f.subject)),
    field('What was said', f.text),
    h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'submit' }, 'Create ticket'), h('button', { class: 'btn', type: 'button', onclick: () => renderQueue() }, 'Cancel')))));
}
