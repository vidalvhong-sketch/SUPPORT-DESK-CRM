import { api } from './api.js';
import { h, mount, when } from './dom.js';
import { S, toast, errText, canWrite } from './state.js';

export const REASONS = [['damaged', 'Damaged item'], ['not_received', 'Not received'], ['wrong_item', 'Wrong item'], ['late_delivery', 'Late delivery'],
  ['quality', 'Quality issue'], ['changed_mind', 'Changed mind / return'], ['subscription', 'Subscription'], ['goodwill', 'Goodwill'], ['other', 'Other']];
export const reasonLabel = (r) => (REASONS.find(([v]) => v === r) || [r, r || 'Other'])[1];
export const fmtMoney = (n, c) => `${Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c || ''}`.trim();
export const fmtTotals = (obj) => (Object.keys(obj || {}).length ? Object.entries(obj).map(([c, n]) => fmtMoney(n, c)).join(' · ') : '0.00');
let lastCurrency = 'USD';
const lab = (text, el) => h('label', { class: 'field' }, text, el);

// Refunds given on this ticket: agents log each one so daily refund totals can be monitored.
export function refundPanel(ticketId) {
  const box = h('div', { class: 'card refunds' }, h('h3', {}, 'Refunds'), h('p', { class: 'muted' }, 'Loading…'));
  const draw = async () => {
    let d;
    try { d = await api('GET', `/api/tickets/${ticketId}/refunds`); } catch { mount(box, h('h3', {}, 'Refunds'), h('p', { class: 'error' }, 'Could not load refunds.')); return; }
    const mine = (r) => S.me.role === 'admin' || r.createdById === S.me.id;
    const list = d.refunds.length ? h('ul', { class: 'dnotes' }, d.refunds.map((r) => h('li', {},
      h('div', { class: 'rf-line' }, h('b', {}, fmtMoney(r.amount, r.currency)), h('span', { class: 'badge' }, r.type === 'store_credit' ? 'Store credit' : 'Refund'),
        h('span', { class: 'muted rf-reason' }, reasonLabel(r.reason)),
        canWrite() && mine(r) ? h('button', { class: 'x', type: 'button', title: 'Remove this entry', 'aria-label': 'Remove this refund entry', onclick: async (e) => {
          const b = e.currentTarget;
          if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Remove?'; setTimeout(() => { b.dataset.armed = ''; b.textContent = '×'; }, 3000); return; }
          try { await api('DELETE', `/api/refunds/${r.id}`); draw(); } catch (x) { toast(errText(x)); }
        } }, '×') : null),
      h('div', { class: 'muted' }, [r.orderName, `${r.by || 'Agent'} · ${when(r.createdAt)}`].filter(Boolean).join(' · ')),
      r.note ? h('div', { class: 'tx' }, r.note) : null,
      statusLine(r, draw)))) : h('p', { class: 'muted' }, 'No refunds on this ticket.');

    let form = null;
    if (canWrite()) {
      const f = {
        amount: h('input', { class: 'input', inputmode: 'decimal', placeholder: '0.00', required: true }),
        currency: h('input', { class: 'input', value: lastCurrency, maxlength: '3' }),
        type: h('select', { class: 'input' }, h('option', { value: 'refund' }, 'Refund (money back)'), h('option', { value: 'store_credit' }, 'Store credit')),
        reason: h('select', { class: 'input' }, REASONS.map(([v, l]) => h('option', { value: v }, l))),
        orderName: h('input', { class: 'input', placeholder: '#1234' }),
        note: h('input', { class: 'input', placeholder: 'optional' }),
      };
      let approval = false;
      form = h('form', { class: 'refund-form', onsubmit: async (e) => {
        e.preventDefault();
        try {
          await api('POST', `/api/tickets/${ticketId}/refunds`, { amount: f.amount.value.trim(), currency: f.currency.value.trim().toUpperCase(), type: f.type.value, reason: f.reason.value, orderName: f.orderName.value, note: f.note.value, approval });
          lastCurrency = f.currency.value.trim().toUpperCase() || 'USD';
          toast(approval ? 'Sent to the store manager for approval.' : 'Refund logged.'); draw();
        } catch (x) { toast({ amount: 'Amount must be more than 0, like 25.50.', currency: 'Currency is 3 letters, like USD.' }[x.data?.field] || errText(x)); }
      } }, h('h4', {}, 'Log a refund'),
      h('div', { class: 'rf-amount' }, lab('Amount', f.amount), lab('Currency', f.currency)),
      lab('Type', f.type), lab('Reason', f.reason), lab('Order', f.orderName), lab('Note', f.note),
      h('div', { class: 'rf-btns' },
        h('button', { class: 'btn', type: 'submit', onclick: () => { approval = false; } }, 'Log refund'),
        h('button', { class: 'btn ask', type: 'submit', title: 'Not sure? Send it to the store manager first. It counts only after it is approved and refunded.', onclick: () => { approval = true; } }, 'Ask manager to approve')));
    }
    const credit = Object.keys(d.storeCredit).length ? ` · store credit ${fmtTotals(d.storeCredit)}` : '';
    mount(box, h('div', { class: 'row' }, h('h3', {}, 'Refunds'), h('span', { class: 'spacer' }), h('b', {}, fmtTotals(d.totals))),
      credit ? h('p', { class: 'muted' }, credit.slice(3)) : null, list, form);
  };
  draw();
  const onLive = (e) => { if (!document.body.contains(box)) { window.removeEventListener('desk:refunds', onLive); return; } if (String(e.detail.ticketId) === String(ticketId)) draw(); };
  window.addEventListener('desk:refunds', onLive);
  return box;
}

// Where an approval request stands, and what the agent does next.
function statusLine(r, redraw) {
  if (!r.status || r.status === 'logged') return null;
  const by = r.decidedBy || 'the manager';
  if (r.status === 'requested') return h('div', { class: 'rf-status st-requested' }, '⏳ Waiting for manager approval — not counted yet');
  if (r.status === 'declined') return h('div', { class: 'rf-status st-declined' }, h('b', {}, `Declined by ${by}`), r.decisionNote ? h('div', {}, r.decisionNote) : null);
  if (r.status === 'refunded') return h('div', { class: 'rf-status st-refunded' }, `✓ Approved by ${by} · refunded ${when(r.refundedAt)}`);
  return h('div', { class: 'rf-status st-approved' }, h('b', {}, `Approved by ${by}`), r.decisionNote ? h('div', {}, r.decisionNote) : null,
    h('div', { class: 'muted' }, 'Refund it in Shopify, then mark it here so it counts.'),
    canWrite() ? h('button', { class: 'btn small', type: 'button', onclick: async () => { try { await api('POST', `/api/refunds/${r.id}/refunded`); toast('Marked as refunded.'); redraw(); } catch (x) { toast(errText(x)); } } }, 'Mark as refunded') : null);
}
