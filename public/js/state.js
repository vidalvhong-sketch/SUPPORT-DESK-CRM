export const S = {
  me: null, config: null, branding: null, stores: [], agents: [], folders: [],
  view: 'open', folder: null, storeId: '', channel: '', q: '', page: 1, selId: null, counts: {},
};
let tt;
export function toast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg; el.classList.add('on');
  clearTimeout(tt); tt = setTimeout(() => el.classList.remove('on'), 3200);
}
export const ERRORS = {
  read_only: 'This workspace is read-only right now.', forbidden: 'You do not have permission to do that.',
  no_inbox: "Replies are not set up for this one yet (Integrations → Set up replies).", send_failed: 'The email provider did not accept the message. Try again.',
  empty: 'Write something first.', login_failed: 'Could not sign in to that mailbox. Check the server, port and app password.',
  last_admin: 'At least one admin must remain.', exists: 'That email is already added.',
};
export const errText = (e) => ERRORS[e?.message] || (e?.data?.field ? `Please check ${e.data.field}.` : 'Something went wrong.');
// E-commerce workspaces talk about stores and show Shopify; general ones talk about inboxes and hide Shopify.
export const isEcom = () => S.branding?.businessType !== 'general';
export const T = () => (isEcom()
  ? { one: 'Store', many: 'Stores', all: 'All stores', lower: 'store' }
  : { one: 'Inbox', many: 'Inboxes', all: 'All inboxes', lower: 'inbox' });
export const isAdmin = () => S.me?.role === 'admin';
export const canWrite = () => !!S.me && ['admin', 'agent'].includes(S.me.role) && !S.config?.readOnly;

// True while the ticket list is the page being shown; async redraws of the list check it so they never cover Settings, Reports, etc.
const OTHER_PAGES = ['#settings', '#integrations', '#reports', '#chargebacks', '#help', '#team', '#approvals'];
export const isQueueRoute = () => !OTHER_PAGES.some((p) => (location.hash || '#queue').startsWith(p)) && !(!location.hash && ['chargeback', 'manager'].includes(S.me?.role));
