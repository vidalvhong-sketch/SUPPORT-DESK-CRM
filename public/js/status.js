import { api } from './api.js';
import { h } from './dom.js';
import { toast } from './state.js';

// Agent status: chosen by each person; "Offline" means the desk isn't open (no check-in for 90 s).
export const STATUSES = [['online', 'Online'], ['break', 'Break'], ['meeting', 'Meeting'], ['unavailable', 'Unavailable'], ['back_office', 'Back office']];
export const statusName = (s) => (s === 'offline' ? 'Offline' : (STATUSES.find(([v]) => v === s) || [s, s])[1]);
export const statusDot = (s) => h('span', { class: `sdot ${s}`, 'aria-hidden': 'true' });

// Top-bar picker + a check-in every 30 s while the desk is open.
export async function startStatus(slot) {
  let cur = 'online';
  try { cur = (await api('GET', '/api/me/status')).status; } catch { /* keep default */ }
  const dot = statusDot(cur);
  const sel = h('select', { class: 'status-pick', 'aria-label': 'My status', onchange: async () => {
    try { const r = await api('PUT', '/api/me/status', { status: sel.value }); dot.className = `sdot ${r.status}`; toast(`Status: ${statusName(r.status)}`); }
    catch { toast('Could not change your status.'); sel.value = cur; }
    cur = sel.value;
  } }, STATUSES.map(([v, l]) => h('option', { value: v, selected: v === cur }, l)));
  slot.replaceChildren(dot, sel);
  const beat = () => api('POST', '/api/me/heartbeat', undefined, { noRedirect: true }).catch(() => {});
  await beat();
  setInterval(beat, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) beat(); });
}
