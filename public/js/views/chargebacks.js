import { api } from '../api.js';
import { h, mount, ago } from '../dom.js';
import { S, T } from '../state.js';
import { DSTATUS, statusBadge, money, dueClass, canEditDisputes } from '../disputes.js';

// The chargeback team's home: every case, filtered by status and store, deadlines first.
const state = { status: 'open', storeId: '' };
const TABS = [['open', 'Open cases'], ...DSTATUS.filter(([v]) => !['new'].includes(v)), ['', 'All']];

export async function renderChargebacks() {
  const main = document.getElementById('main');
  const listBox = h('div', {}, h('div', { class: 'empty' }, 'Loading…'));
  mount(main, h('div', { class: 'page chargebacks' },
    h('div', { class: 'row' }, h('h2', {}, 'Chargebacks'), h('span', { class: 'spacer' }),
      h('select', { class: 'input', 'aria-label': `${T().one} filter`, onchange: (e) => { state.storeId = e.target.value; renderChargebacks(); } },
        h('option', { value: '' }, T().all), S.stores.map((s) => h('option', { value: s.id, selected: String(s.id) === state.storeId }, s.name)))),
    h('p', { class: 'muted' }, canEditDisputes()
      ? 'Open a ticket to update its chargeback status, amount, deadline and notes. To start a new case, open the customer’s ticket and click “Open a chargeback case”.'
      : 'Chargeback cases recorded by the chargeback team.'),
    h('div', { class: 'tabs', role: 'tablist' }, TABS.map(([v, l]) => h('button', { class: 'tab' + (v === state.status ? ' on' : ''), type: 'button', role: 'tab', 'aria-selected': v === state.status ? 'true' : 'false',
      onclick: () => { state.status = v; renderChargebacks(); } }, l))),
    listBox));
  let rows;
  try { rows = (await api('GET', '/api/disputes?' + new URLSearchParams({ ...(state.status ? { status: state.status } : {}), ...(state.storeId ? { storeId: state.storeId } : {}) }))).disputes; }
  catch { mount(listBox, h('div', { class: 'empty' }, 'Could not load chargebacks.')); return; }
  if (!rows.length) { mount(listBox, h('div', { class: 'empty' }, 'No chargeback cases here.')); return; }
  mount(listBox, h('div', { class: 'scroll' }, h('table', { class: 'tbl' },
    h('thead', {}, h('tr', {}, ['Ticket', T().one, 'Customer', 'Order', 'Status', 'Disputed', 'Won', 'Lost', 'Evidence due', 'Latest note', 'Updated'].map((c) => h('th', {}, c)))),
    h('tbody', {}, rows.map((d) => h('tr', {},
      h('td', {}, h('a', { href: `#ticket-${d.ticketId}` }, d.subject || `Ticket ${d.ticketId}`)),
      h('td', {}, d.storeName || ''), h('td', {}, d.customer || d.email || ''), h('td', {}, d.orderName || ''),
      h('td', {}, statusBadge(d.status)), h('td', {}, money(d.amount, d.currency)), h('td', {}, money(d.amountWon, d.currency)), h('td', {}, money(d.amountLost, d.currency)),
      h('td', { class: ['won', 'lost', 'accepted'].includes(d.status) ? '' : dueClass(d.dueDate) }, d.dueDate || ''),
      h('td', { class: 'muted clip' }, d.lastNote || ''),
      h('td', { class: 'muted' }, `${ago(d.updatedAt)}${d.updatedBy ? ` · ${d.updatedBy}` : ''}`)))))));
}
