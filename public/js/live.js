import { api } from './api.js';
import { S } from './state.js';

// Live updates over Server-Sent Events: refresh the queue, the open ticket, and ping when the tab is in the background.
const NOTIFY_KEY = 'sd-notify';
let unread = 0;
let baseTitle = document.title;
let refreshTimer = null;

export const notificationsOn = () => typeof Notification !== 'undefined' && Notification.permission === 'granted' && localStorage.getItem(NOTIFY_KEY) !== 'off';
export async function enableNotifications() {
  if (typeof Notification === 'undefined') return 'unsupported';
  const p = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (p === 'granted') localStorage.setItem(NOTIFY_KEY, 'on');
  return p;
}
export function disableNotifications() { localStorage.setItem(NOTIFY_KEY, 'off'); }

function scheduleRefresh(onRefresh) {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(onRefresh, 700);
}

function bumpUnread() {
  if (!document.hidden) return;
  unread += 1;
  document.title = `(${unread}) ${baseTitle}`;
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { unread = 0; document.title = baseTitle; }
});

async function ping(ticketId, title, fallbackBody) {
  if (!document.hidden || !notificationsOn()) return;
  let body = fallbackBody;
  try {
    const { ticket } = await api('GET', `/api/tickets/${ticketId}`, undefined, { noRedirect: true });
    body = `${ticket.customer?.name || ticket.customer?.email || 'Customer'}: ${ticket.subject}`;
    if (ticket.assignee && ticket.assignee.id !== S.me.id && title !== 'Assigned to you') return; // someone else's ticket
  } catch { /* use fallback text */ }
  const n = new Notification(title, { body, tag: `ticket-${ticketId}`, icon: S.branding?.hasLogo ? '/api/branding/logo' : undefined });
  n.onclick = () => { window.focus(); location.hash = `#ticket-${ticketId}`; n.close(); };
}

// Refund approvals: managers hear about new requests, the agent about the decision.
function onRefund(e) {
  window.dispatchEvent(new CustomEvent('desk:refunds', { detail: e }));
  const manager = ['admin', 'manager'].includes(S.me?.role);
  if (e.kind === 'refund_request' && manager) {
    import('./app.js').then((m) => m.refreshApprovalCount());
    if (location.hash.startsWith('#approvals')) import('./views/approvals.js').then((m) => m.renderApprovals());
    bumpUnread(); notifyText(e.ticketId, 'Refund approval needed', 'An agent asked you to approve a refund', '#approvals');
  } else if (e.kind === 'refund_decision' && e.userId === S.me?.id) {
    bumpUnread(); notifyText(e.ticketId, e.decision === 'approved' ? 'Refund approved' : 'Refund declined', 'Open the ticket to see the manager’s note', `#ticket-${e.ticketId}`);
  }
}
function notifyText(ticketId, title, body, hash) {
  if (!document.hidden || !notificationsOn()) return;
  const n = new Notification(title, { body, tag: `refund-${ticketId}` });
  n.onclick = () => { window.focus(); location.hash = hash; n.close(); };
}

export function startLive({ onRefresh }) {
  if (typeof EventSource === 'undefined') return;
  baseTitle = document.title;
  const es = new EventSource('/api/events');
  es.onmessage = (m) => {
    let e;
    try { e = JSON.parse(m.data); } catch { return; }
    if (e.kind === 'refund_request' || e.kind === 'refund_decision') { onRefund(e); return; }
    if (!['ticket', 'message', 'note'].includes(e.kind)) return;
    scheduleRefresh(onRefresh);
    const mine = (e.kind === 'message' && e.sentBy === S.me.id) || (e.kind === 'note' && e.authorId === S.me.id);
    if (!mine && String(e.ticketId) === String(S.selId)) window.dispatchEvent(new CustomEvent('desk:ticket-activity', { detail: e }));
    if (e.kind === 'ticket' && e.created) { bumpUnread(); ping(e.ticketId, 'New ticket', 'A new ticket arrived'); }
    else if (e.kind === 'message' && e.direction === 'in') { bumpUnread(); ping(e.ticketId, 'New customer reply', 'A customer replied'); }
    else if (e.kind === 'ticket' && e.assigneeId === S.me.id && e.prevAssigneeId !== S.me.id) ping(e.ticketId, 'Assigned to you', 'A ticket was assigned to you');
  };
  // EventSource reconnects by itself; after a reconnect, catch up once.
  es.onopen = () => scheduleRefresh(onRefresh);
}
