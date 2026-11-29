import { api } from './api.js';
import { h, mount, when } from './dom.js';
import { S, toast, errText } from './state.js';

// Shared chargeback labels and the case panel shown on every ticket.
export const DSTATUS = [['new', 'New'], ['pending_docs', 'Pending documents'], ['docs_submitted', 'Evidence submitted'], ['under_review', 'Under review (bank)'],
  ['won', 'Won'], ['lost', 'Lost'], ['accepted', 'Accepted / refunded']];
export const DREASON = [['', 'Not set'], ['fraud', 'Fraud / unauthorized'], ['not_received', 'Item not received'], ['not_as_described', 'Not as described'],
  ['duplicate', 'Duplicate charge'], ['subscription', 'Subscription cancelled'], ['credit_not_processed', 'Refund not processed'], ['other', 'Other']];
export const statusLabel = (s) => (DSTATUS.find(([v]) => v === s) || [s, s])[1];
export const statusBadge = (s) => h('span', { class: `badge dstat ${s}` }, statusLabel(s));
export const canEditDisputes = () => ['admin', 'chargeback'].includes(S.me?.role);
export const money = (a, c) => (a === null || a === undefined || a === '' ? '-' : `${Number(a).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c || ''}`.trim());
export function dueClass(due) {
  if (!due) return '';
  const days = (Date.parse(due) - Date.parse(new Date().toISOString().slice(0, 10))) / 86400000;
  return days < 0 ? 'overdue' : days <= 3 ? 'due-soon' : '';
}

export function disputePanel(ticketId) {
  const box = h('div', { class: 'card dispute' }, h('h3', {}, 'Chargeback'), h('p', { class: 'muted' }, 'Loading…'));
  const draw = async () => {
    let d;
    try { d = await api('GET', `/api/tickets/${ticketId}/dispute`); } catch { mount(box, h('h3', {}, 'Chargeback'), h('p', { class: 'error' }, 'Could not load the chargeback case.')); return; }
    const edit = canEditDisputes();
    if (!d.dispute) {
      mount(box, h('h3', {}, 'Chargeback'), h('p', { class: 'muted' }, 'No chargeback case on this ticket.'),
        edit ? h('button', { class: 'btn', type: 'button', onclick: async () => { try { await api('PUT', `/api/tickets/${ticketId}/dispute`, { status: 'new' }); draw(); } catch (x) { toast(errText(x)); } } }, 'Open a chargeback case') : null);
      return;
    }
    const c = d.dispute;
    const f = {
      status: h('select', { class: 'input', disabled: !edit }, DSTATUS.map(([v, l]) => h('option', { value: v, selected: v === c.status }, l))),
      amount: h('input', { class: 'input', inputmode: 'decimal', value: c.amount ?? '', disabled: !edit, placeholder: '0.00' }),
      currency: h('input', { class: 'input', value: c.currency || 'USD', disabled: !edit, maxlength: '3' }),
      reason: h('select', { class: 'input', disabled: !edit }, DREASON.map(([v, l]) => h('option', { value: v, selected: v === (c.reason || '') }, l))),
      dueDate: h('input', { class: 'input', type: 'date', value: c.dueDate || '', disabled: !edit }),
      orderName: h('input', { class: 'input', value: c.orderName || '', disabled: !edit, placeholder: '#1234' }),
      amountWon: h('input', { class: 'input', inputmode: 'decimal', value: c.amountWon ?? '', disabled: !edit, placeholder: 'filled when won' }),
      amountLost: h('input', { class: 'input', inputmode: 'decimal', value: c.amountLost ?? '', disabled: !edit, placeholder: 'incl. fees' }),
    };
    const field = (label, el) => h('label', { class: 'field' }, label, el);
    const save = h('button', { class: 'btn primary', type: 'submit' }, 'Save');
    const form = h('form', { onsubmit: async (e) => {
      e.preventDefault();
      save.disabled = true;
      try {
        await api('PUT', `/api/tickets/${ticketId}/dispute`, { status: f.status.value, amount: f.amount.value.trim(), currency: f.currency.value.trim().toUpperCase(),
          reason: f.reason.value, dueDate: f.dueDate.value, orderName: f.orderName.value, amountWon: f.amountWon.value.trim(), amountLost: f.amountLost.value.trim() });
        toast('Chargeback saved.'); draw();
      } catch (x) {
        const L = { amount: 'Amount must be a number like 59.99.', amountWon: 'Amount won must be a number like 59.99.', amountLost: 'Amount lost must be a number like 15.00.', currency: 'Currency is 3 letters, like USD.', dueDate: 'Check the deadline date.' };
        toast(L[x.data?.field] || errText(x)); save.disabled = false;
      }
    } }, field('Status', f.status), h('div', { class: 'grid2' }, field('Amount', f.amount), field('Currency', f.currency)), field('Reason', f.reason),
    h('div', { class: 'grid2' }, field('Evidence deadline', f.dueDate), field('Order', f.orderName)),
    h('div', { class: 'grid2' }, field('Amount won', f.amountWon), field('Amount lost', f.amountLost)), edit ? save : null);

    const note = h('textarea', { class: 'input', rows: '3', placeholder: 'What you did, what you sent, what you are waiting for…', 'aria-label': 'Chargeback note' });
    const addNote = edit ? h('form', { class: 'dnote', onsubmit: async (e) => {
      e.preventDefault();
      if (!note.value.trim()) return toast('Write a note first.');
      try { await api('POST', `/api/tickets/${ticketId}/dispute/notes`, { body: note.value }); draw(); } catch (x) { toast(errText(x)); }
    } }, note, h('button', { class: 'btn', type: 'submit' }, 'Add chargeback note')) : null;

    mount(box, h('div', { class: 'row' }, h('h3', {}, 'Chargeback'), h('span', { class: 'spacer' }), statusBadge(c.status)),
      h('div', { class: 'cb-sum' },
        h('div', {}, h('span', { class: 'muted' }, 'Pending'), h('b', {}, ['won', 'lost', 'accepted'].includes(c.status) ? '-' : money(c.amount, c.currency))),
        h('div', {}, h('span', { class: 'muted' }, 'Won'), h('b', { class: 'won' }, money(c.amountWon, c.currency))),
        h('div', {}, h('span', { class: 'muted' }, 'Lost'), h('b', { class: 'lost' }, money(c.amountLost, c.currency)))),
      c.dueDate && !['won', 'lost', 'accepted'].includes(c.status) ? h('p', { class: `due ${dueClass(c.dueDate)}` }, `Evidence due ${c.dueDate}`) : null,
      form,
      h('h4', {}, 'Chargeback notes'),
      d.notes.length ? h('ul', { class: 'dnotes' }, d.notes.map((n) => h('li', {}, h('div', { class: 'muted' }, `${n.author || 'Team'} · ${when(n.createdAt)}`), h('div', { class: 'tx' }, n.body)))) : h('p', { class: 'muted' }, 'No notes yet.'),
      addNote,
      h('details', {}, h('summary', { class: 'muted' }, 'Status history'),
        h('ul', { class: 'dnotes' }, d.events.map((e) => h('li', { class: 'muted' }, `${when(e.at)} · ${e.by || 'Team'}: ${e.from ? `${statusLabel(e.from)} → ` : ''}${statusLabel(e.to)}`)))));
  };
  draw();
  return box;
}
