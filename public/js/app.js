import { api } from './api.js';
import { h, mount } from './dom.js';
import { applyPrefs, applyBranding } from './prefs.js';
import { S, T, isQueueRoute } from './state.js';
import { renderQueue } from './views/queue.js';
import { renderSettings } from './views/settings.js';
import { renderIntegrations } from './views/integrations.js';
import { startLive } from './live.js';
import { renderReports } from './views/reports.js';
import { renderChargebacks } from './views/chargebacks.js';
import { renderHelp } from './views/help.js';
import { renderTeam } from './views/team.js';
import { renderApprovals } from './views/approvals.js';
import { startStatus } from './status.js';
import { startPhone } from './phone.js';

const VIEWS = [['open', 'Open'], ['mine', 'Assigned to me'], ['unassigned', 'Unassigned'], ['pending', 'Pending'], ['closed', 'Closed'], ['all', 'All tickets']];
const CHANNELS = [['', 'All channels'], ['email', 'Email'], ['call', 'Calls'], ['chat', 'Chat'], ['sms', 'SMS']];

export async function refreshCounts() {
  const p = new URLSearchParams({ storeId: S.storeId, channel: S.channel });
  S.counts = await api('GET', '/api/tickets/counts?' + p);
  if (canApprove()) { try { S.approvalsWaiting = (await api('GET', '/api/refund-approvals/count')).waiting; } catch { /* ignore */ } }
  renderNav();
}
const canApprove = () => ['admin', 'manager'].includes(S.me?.role);
export async function refreshApprovalCount() {
  if (!canApprove()) return;
  try { S.approvalsWaiting = (await api('GET', '/api/refund-approvals/count')).waiting; } catch { return; }
  renderNav();
}

export function renderNav() {
  const nav = document.getElementById('nav');
  const hash = location.hash || '#queue';
  const inQueue = !hash.startsWith('#settings') && !hash.startsWith('#integrations') && !hash.startsWith('#reports') && !hash.startsWith('#chargebacks') && !hash.startsWith('#help') && !hash.startsWith('#team') && !hash.startsWith('#approvals');
  const go = (v) => () => { S.view = v; S.folder = null; S.page = 1; S.selId = null; location.hash = '#queue'; renderQueue(); renderNav(); };
  mount(nav,
    VIEWS.map(([k, l]) => h('button', { class: 'nv' + (inQueue && !S.folder && S.view === k ? ' on' : ''), type: 'button', onclick: go(k) }, h('i', { class: 'vdot v-' + k }), h('span', {}, l), h('b', {}, S.counts[k] ?? ''))),
    S.folders.length ? h('div', { class: 'nh' }, 'Folders') : null,
    S.folders.map((f) => h('button', { class: 'nv' + (inQueue && S.folder === f.id ? ' on' : ''), type: 'button',
      onclick: () => { S.folder = f.id; S.page = 1; S.selId = null; location.hash = '#queue'; renderQueue(); renderNav(); } },
      h('i', { class: 'vdot fdot', 'data-color': f.color }), h('span', {}, f.name), h('b', {}, S.counts.folders?.[f.id] ?? ''))),
    h('div', { class: 'nh' }, T().one),
    h('select', { class: 'input', 'aria-label': `${T().one} filter`, onchange: (e) => { S.storeId = e.target.value; S.page = 1; refreshCounts(); renderQueue(); } },
      h('option', { value: '' }, T().all), S.stores.map((s) => h('option', { value: s.id, selected: String(s.id) === String(S.storeId) }, s.name))),
    h('div', { class: 'nh' }, 'Channel'),
    h('select', { class: 'input', 'aria-label': 'Channel filter', onchange: (e) => { S.channel = e.target.value; S.page = 1; refreshCounts(); renderQueue(); } },
      CHANNELS.map(([k, l]) => h('option', { value: k, selected: k === S.channel }, l))),
    h('div', { class: 'nh' }, 'Workspace'),
    ['admin', 'agent'].includes(S.me.role) ? h('a', { class: 'nv', href: '/reply-desk.html', target: '_blank', rel: 'noopener' }, h('span', {}, '✨ Reply Desk ↗')) : null,
    canApprove() ? h('a', { class: 'nv' + (hash.startsWith('#approvals') ? ' on' : ''), href: '#approvals' }, h('span', {}, 'Approvals'), h('b', { class: S.approvalsWaiting ? 'hot' : '' }, S.approvalsWaiting || '')) : null,
    ['admin', 'observer', 'chargeback', 'manager'].includes(S.me.role) ? h('a', { class: 'nv' + (hash.startsWith('#chargebacks') ? ' on' : ''), href: '#chargebacks' }, h('span', {}, 'Chargebacks')) : null,
    ['admin', 'observer', 'manager'].includes(S.me.role) ? h('a', { class: 'nv' + (hash.startsWith('#reports') ? ' on' : ''), href: '#reports' }, h('span', {}, 'Reports')) : null,
    ['admin', 'observer', 'manager'].includes(S.me.role) ? h('a', { class: 'nv' + (hash.startsWith('#team') ? ' on' : ''), href: '#team' }, h('span', {}, 'Team')) : null,
    h('a', { class: 'nv' + (hash.startsWith('#settings') ? ' on' : ''), href: '#settings' }, h('span', {}, 'Settings')),
    S.me.role === 'admin' ? h('a', { class: 'nv' + (hash.startsWith('#integrations') ? ' on' : ''), href: '#integrations' }, h('span', {}, 'Integrations')) : null,
    h('a', { class: 'nv' + (hash.startsWith('#help') ? ' on' : ''), href: '#help' }, h('span', {}, 'Help Center')),
  );
  nav.querySelectorAll('.fdot').forEach((d) => { d.style.background = d.dataset.color; });
}

function route() {
  const hash = location.hash || '#queue';
  if (hash.startsWith('#settings')) renderSettings();
  else if (hash.startsWith('#integrations')) renderIntegrations();
  else if (hash.startsWith('#reports')) renderReports();
  else if (hash.startsWith('#help')) renderHelp();
  else if (hash.startsWith('#team')) renderTeam();
  else if (hash.startsWith('#approvals') || (!location.hash && S.me.role === 'manager')) renderApprovals();
  else if (hash.startsWith('#chargebacks') || (!location.hash && S.me.role === 'chargeback')) renderChargebacks();
  else {
    const m = hash.match(/^#ticket-(\d+)$/);
    S.selId = m ? Number(m[1]) : null;
    renderQueue();
  }
  renderNav();
}

export async function reloadBasics() {
  S.branding = await api('GET', '/api/branding');
  applyBranding(S.branding);
  S.stores = (await api('GET', '/api/stores')).stores;
  S.agents = (await api('GET', '/api/agents')).agents;
  S.folders = (await api('GET', '/api/folders')).folders;
}

async function boot() {
  let me;
  try { me = await api('GET', '/auth/me', undefined, { noRedirect: true }); } catch { location.href = '/login.html'; return; }
  if (!me.twoFactorOk) { location.href = '/login.html'; return; }
  S.me = me;
  applyPrefs(me);
  S.config = await api('GET', '/auth/config');
  await reloadBasics();
  document.getElementById('me-name').textContent = me.name || me.email;
  document.getElementById('readonly-banner').hidden = !S.config.readOnly;
  const badge = document.getElementById('mode-badge');
  if (S.config.sendMode === 'draft') { badge.hidden = false; badge.textContent = 'Test mode: replies save as drafts'; }
  document.getElementById('logout').addEventListener('click', async () => { await api('POST', '/auth/logout'); location.href = '/login.html'; });
  window.addEventListener('hashchange', route);
  await refreshCounts();
  if (S.me.role !== 'observer') await startStatus(document.getElementById('my-status')); // check in before the first screen (Team shows you online)
  if (['admin', 'agent'].includes(S.me.role)) await startPhone(document.getElementById('phone-slot')); // before the first screen, so tickets know the phone is on
  route();
  // Only redraw the ticket list while the person is actually on it (not mid-way to Settings, Reports, etc.).
  startLive({ onRefresh: async () => { await refreshCounts(); if (isQueueRoute()) renderQueue({ keepTicket: true }); } });
}
boot();
