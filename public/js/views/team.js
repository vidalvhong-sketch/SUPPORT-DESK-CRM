import { api } from '../api.js';
import { h, mount, ago } from '../dom.js';
import { STATUSES, statusName, statusDot } from '../status.js';

// Who is working right now. Refreshes every 15 s while open.
let timer = null;
const ROLE = { admin: 'Admin', agent: 'Agent', chargeback: 'Chargeback team', manager: 'Store manager' };
const dur = (since) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(since)) / 60000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

export async function renderTeam() {
  const main = document.getElementById('main');
  const body = h('div', {}, h('div', { class: 'empty' }, 'Loading…'));
  mount(main, h('div', { class: 'page team' }, h('h2', {}, 'Team'),
    h('p', { class: 'muted' }, 'Everyone’s status right now. Offline means their desk isn’t open. Updates every 15 seconds.'), body));
  const draw = async () => {
    if (!document.body.contains(body)) { clearInterval(timer); timer = null; return; }
    let team;
    try { team = (await api('GET', '/api/team')).team; } catch { mount(body, h('div', { class: 'empty' }, 'Could not load the team.')); return; }
    const counts = Object.fromEntries([...STATUSES.map(([v]) => [v, 0]), ['offline', 0]]);
    team.forEach((u) => { counts[u.shown]++; });
    mount(body,
      h('div', { class: 'tiles' }, Object.entries(counts).map(([k, n]) => h('div', { class: 'tile' }, h('span', { class: 'tl' }, statusDot(k), ' ', statusName(k)), h('b', { class: 'tv' }, String(n))))),
      h('div', { class: 'scroll' }, h('table', { class: 'tbl' },
        h('thead', {}, h('tr', {}, ['Person', 'Access', 'Status', 'For', 'Last seen'].map((c) => h('th', {}, c)))),
        h('tbody', {}, team.sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name)).map((u) => h('tr', { class: u.online ? '' : 'off' },
          h('td', {}, h('b', {}, u.name), h('div', { class: 'muted' }, u.email)),
          h('td', {}, ROLE[u.role] || u.role),
          h('td', {}, statusDot(u.shown), ' ', statusName(u.shown), !u.online && u.status !== 'online' ? h('span', { class: 'muted' }, ` (set to ${statusName(u.status)})`) : null),
          h('td', {}, u.online ? dur(u.since) : ''),
          h('td', { class: 'muted' }, u.lastSeen ? ago(u.lastSeen) : 'never')))))));
  };
  await draw();
  clearInterval(timer);
  timer = setInterval(draw, 15000);
}
