import { api } from '../api.js';
import { h, mount, when } from '../dom.js';
import { S, T, toast, errText } from '../state.js';
import { reasonLabel, fmtMoney } from '../refunds.js';
import { refreshApprovalCount } from '../app.js';

// Store manager panel: refund requests from agents, approve or decline with an internal note, and download the record for the client.
const TABS = [['requested', 'Waiting'], ['approved', 'Approved'], ['declined', 'Declined'], ['refunded', 'Refunded'], ['all', 'All']];
const today = () => new Date().toLocaleDateString('en-CA');
const monthStart = () => today().slice(0, 8) + '01';
const state = { status: 'requested', storeId: '', from: monthStart(), to: today() };
const STATUS_TEXT = { requested: 'Waiting', approved: 'Approved, not refunded yet', declined: 'Declined', refunded: 'Approved and refunded' };

export async function renderApprovals() {
  const main = document.getElementById('main');
  const listBox = h('div', { class: 'ap-list' }, h('div', { class: 'empty' }, 'Loading…'));
  const from = h('input', { class: 'input', type: 'date', value: state.from, 'aria-label': 'From date', onchange: (e) => { state.from = e.target.value; renderApprovals(); } });
  const to = h('input', { class: 'input', type: 'date', value: state.to, 'aria-label': 'To date', onchange: (e) => { state.to = e.target.value; renderApprovals(); } });
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const qs = (extra = {}) => new URLSearchParams({ status: state.status, ...(state.storeId ? { storeId: state.storeId } : {}), from: state.from, to: state.to, tz, ...extra });
  const download = h('button', { class: 'btn primary', type: 'button', onclick: () => { location.href = '/api/refund-approvals.xlsx?' + qs({ status: 'all' }); } }, 'Download (Excel)');
  mount(main, h('div', { class: 'page approvals' },
    h('div', { class: 'row' }, h('h2', {}, 'Refund approvals'), h('span', { class: 'spacer' }),
      h('select', { class: 'input', 'aria-label': `${T().one} filter`, onchange: (e) => { state.storeId = e.target.value; renderApprovals(); } },
        h('option', { value: '' }, T().all), S.stores.map((s) => h('option', { value: s.id, selected: String(s.id) === state.storeId }, s.name)))),
    h('p', { class: 'muted' }, 'Agents send refunds here when they want a manager’s OK. Approve or decline each one; your note is added to the ticket as an internal note. The download covers every request in the dates and store you pick, for sending to the client.'),
    h('div', { class: 'row ap-dates' }, h('label', { class: 'field' }, 'From', from), h('label', { class: 'field' }, 'To', to), h('span', { class: 'spacer' }), download),
    h('div', { class: 'tabs', role: 'tablist' }, TABS.map(([v, l]) => h('button', { class: 'tab' + (v === state.status ? ' on' : ''), type: 'button', role: 'tab', 'aria-selected': String(v === state.status),
      onclick: () => { state.status = v; renderApprovals(); } }, l))),
    listBox));
  let rows;
  // Waiting requests show whatever their date; the other tabs follow the date range.
  try { rows = (await api('GET', '/api/refund-approvals?' + (state.status === 'requested' ? new URLSearchParams({ status: 'requested', ...(state.storeId ? { storeId: state.storeId } : {}) }) : qs()))).requests; }
  catch { mount(listBox, h('div', { class: 'empty' }, 'Could not load refund requests.')); return; }
  if (!rows.length) { mount(listBox, h('div', { class: 'empty' }, state.status === 'requested' ? 'Nothing is waiting for approval.' : 'No requests here for these dates.')); return; }
  mount(listBox, rows.map(card));
}

function card(x) {
  const note = h('textarea', { class: 'input', rows: 2, 'aria-label': 'Internal note (why)', placeholder: 'Why? Optional to approve, needed to decline. Added to the ticket as an internal note.' });
  const decide = async (decision) => {
    if (decision === 'decline' && !note.value.trim()) { toast('Write why you decline it first.'); note.focus(); return; }
    try { await api('POST', `/api/refunds/${x.id}/decision`, { decision, note: note.value }); toast(decision === 'approve' ? 'Approved. The agent has been told.' : 'Declined. The agent has been told.'); refreshApprovalCount(); renderApprovals(); }
    catch (e) { toast(e.data?.error === 'not_waiting' ? 'Someone already decided this request.' : errText(e)); renderApprovals(); }
  };
  return h('article', { class: 'card ap-card st-' + x.status },
    h('div', { class: 'row' }, h('b', { class: 'ap-amount' }, fmtMoney(x.amount, x.currency)), h('span', { class: 'badge' }, x.type === 'store_credit' ? 'Store credit' : 'Refund'),
      h('span', { class: 'badge' }, reasonLabel(x.reason)), h('span', { class: 'spacer' }), h('span', { class: 'pill ap-st st-' + x.status }, STATUS_TEXT[x.status])),
    h('div', { class: 'ap-meta' }, h('a', { href: `#ticket-${x.ticketId}`, class: 'tnum' }, '#' + x.ticketNumber), ` ${x.customer || 'Customer'} · ${x.storeName || ''}${x.orderName ? ' · order ' + x.orderName : ''}`),
    h('div', { class: 'muted' }, `Asked by ${x.requestedBy || 'agent'} · ${when(x.requestedAt)}`),
    x.note ? h('div', { class: 'tx ap-note' }, h('b', {}, 'Agent: '), x.note) : null,
    x.decidedBy ? h('div', { class: 'tx ap-decision' }, h('b', {}, `${x.status === 'declined' ? 'Declined' : 'Approved'} by ${x.decidedBy} · ${when(x.decidedAt)}`), x.decisionNote ? h('div', {}, x.decisionNote) : null) : null,
    x.refundedAt ? h('div', { class: 'muted' }, `Refunded by ${x.refundedBy || 'agent'} · ${when(x.refundedAt)}`) : null,
    x.status === 'requested' ? h('div', { class: 'ap-act' }, note, h('div', { class: 'row' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => decide('approve') }, 'Approve'),
      h('button', { class: 'btn danger', type: 'button', onclick: () => decide('decline') }, 'Decline'),
      h('span', { class: 'spacer' }), h('a', { class: 'btn ghost', href: `#ticket-${x.ticketId}` }, 'Open ticket'))) : null);
}
