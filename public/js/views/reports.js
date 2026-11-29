import { api } from '../api.js';
import { h, mount } from '../dom.js';
import { S, T } from '../state.js';
import { statusLabel, money } from '../disputes.js';

const SVG = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, v);
  for (const k of kids.flat()) if (k) el.append(k);
  return el;
};
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dur = (m) => (m === null || m === undefined ? '-' : m < 60 ? `${m} min` : m < 1440 ? `${(m / 60).toFixed(1)} h` : `${(m / 1440).toFixed(1)} days`);
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

const PRESETS = [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['month', 'This month'], ['custom', 'Custom']];
const state = { preset: '30', from: '', to: '', storeId: '', asTable: false };

function rangeFor(preset) {
  const today = new Date();
  if (preset === 'month') return [ymd(new Date(today.getFullYear(), today.getMonth(), 1)), ymd(today)];
  const start = new Date(today); start.setDate(start.getDate() - Number(preset) + 1);
  return [ymd(start), ymd(today)];
}

export async function renderReports() {
  const main = document.getElementById('main');
  if (!['admin', 'observer'].includes(S.me.role)) { mount(main, h('div', { class: 'empty' }, 'Reports are for admins and view-only users.')); return; }
  if (!state.from) [state.from, state.to] = rangeFor(state.preset);
  const body = h('div', { class: 'reports-body' }, h('div', { class: 'empty' }, 'Loading…'));
  mount(main, h('div', { class: 'page reports' }, h('h2', {}, 'Reports'), filters(), body));
  let d;
  try {
    const p = new URLSearchParams({ from: state.from, to: state.to, tz: tz(), ...(state.storeId ? { storeId: state.storeId } : {}) });
    d = await api('GET', `/api/reports?${p}`);
  } catch { mount(body, h('div', { class: 'empty' }, 'Could not load the report. Check the dates.')); return; }
  mount(body, tiles(d), volume(d), chargebackSection(d), agentTable(d), h('div', { class: 'grid2' }, storeTable(d), channelTable(d)), csatList(d));
}

// One row of filters above everything: date range + store.
function filters() {
  const custom = state.preset === 'custom';
  const from = h('input', { class: 'input', type: 'date', value: state.from, 'aria-label': 'From', disabled: !custom });
  const to = h('input', { class: 'input', type: 'date', value: state.to, 'aria-label': 'To', disabled: !custom });
  const apply = () => { state.from = from.value; state.to = to.value; renderReports(); };
  from.onchange = apply; to.onchange = apply;
  return h('div', { class: 'filters row' },
    h('select', { class: 'input', 'aria-label': 'Date range', onchange: (e) => { state.preset = e.target.value; if (state.preset !== 'custom') [state.from, state.to] = rangeFor(state.preset); renderReports(); } },
      PRESETS.map(([v, l]) => h('option', { value: v, selected: v === state.preset }, l))),
    from, to,
    h('select', { class: 'input', 'aria-label': `${T().one} filter`, onchange: (e) => { state.storeId = e.target.value; renderReports(); } },
      h('option', { value: '' }, T().all), S.stores.map((s) => h('option', { value: s.id, selected: String(s.id) === state.storeId }, s.name))));
}

function tile(label, value, sub) {
  return h('div', { class: 'tile' }, h('span', { class: 'tl' }, label), h('b', { class: 'tv' }, value), sub ? h('span', { class: 'ts' }, sub) : null);
}

function tiles(d) {
  const s = d.summary;
  const qaRate = d.qa.checks ? `${Math.round((d.qa.passed / d.qa.checks) * 100)}% passed` : 'No checks yet';
  return h('div', { class: 'tiles' },
    tile('Tickets created', String(s.created)),
    tile('Closed', String(s.closed)),
    tile('Open now', String(s.openNow), 'not closed, any date'),
    tile('First response', dur(s.firstResponseMedianMinutes), 'median'),
    tile('Resolution time', dur(s.resolutionMedianMinutes), 'median, created to closed'),
    tile('Replies sent', String(s.replies)),
    tile('Customer satisfaction', d.csat.average === null ? '-' : `${d.csat.average} / 5`, d.csat.count ? `${d.csat.satisfiedPct}% happy · ${d.csat.count} ratings` : 'No ratings yet'),
    tile('AI reply check', qaRate, d.qa.sentWithIssues ? `${d.qa.sentWithIssues} sent despite warnings` : null));
}

// Daily created vs closed: grouped bars, legend, hover tooltip, and a table view.
function volume(d) {
  const wrap = h('section', { class: 'card viz-root' });
  const toggle = h('button', { class: 'btn', type: 'button', onclick: () => { state.asTable = !state.asTable; draw(); } });
  const head = h('div', { class: 'row' }, h('h3', {}, 'Tickets per day'), h('span', { class: 'spacer' }),
    h('span', { class: 'legend' }, h('i', { class: 'sw s1' }), 'Created', h('i', { class: 'sw s2' }), 'Closed'), toggle);
  const area = h('div', {});
  const draw = () => {
    toggle.textContent = state.asTable ? 'Show as chart' : 'Show as table';
    mount(area, state.asTable ? dailyTable(d.daily) : dailyChart(d.daily));
  };
  draw();
  mount(wrap, head, area);
  return wrap;
}

function dailyTable(days) {
  return h('div', { class: 'scroll' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, 'Day'), h('th', {}, 'Created'), h('th', {}, 'Closed'))),
    h('tbody', {}, days.map((x) => h('tr', {}, h('td', {}, x.day), h('td', {}, String(x.created)), h('td', {}, String(x.closed)))))));
}

function dailyChart(days) {
  const W = 760; const H = 220; const L = 32; const B = 24; const T0 = 8;
  const max = Math.max(1, ...days.map((x) => Math.max(x.created, x.closed)));
  const step = Math.ceil(max / 4) || 1; const top = step * 4;
  const slot = (W - L) / days.length;
  const bw = Math.max(2, Math.min(14, (slot - 4) / 2 - 1));
  const y = (v) => T0 + (H - T0 - B) * (1 - v / top);
  const tip = h('div', { class: 'tip', hidden: true, role: 'status' });
  const bar = (x, v, cls) => {
    if (!v) return null;
    const yt = y(v); const hgt = H - B - yt; const r = Math.min(4, bw / 2, hgt);
    // rounded data end at the top, square at the baseline
    return svg('path', { class: cls, d: `M${x},${H - B} V${yt + r} Q${x},${yt} ${x + r},${yt} H${x + bw - r} Q${x + bw},${yt} ${x + bw},${yt + r} V${H - B} Z` });
  };
  const labelEvery = Math.ceil(days.length / 8);
  const chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': 'Tickets created and closed per day' },
    [0, 1, 2, 3, 4].map((i) => svg('g', {}, svg('line', { class: 'grid', x1: L, x2: W, y1: y(step * i), y2: y(step * i) }),
      svg('text', { class: 'ax', x: L - 6, y: y(step * i) + 4, 'text-anchor': 'end' }, String(step * i)))),
    days.map((x, i) => {
      const cx = L + slot * i + slot / 2;
      return svg('g', {},
        bar(cx - bw - 1, x.created, 's1'), bar(cx + 1, x.closed, 's2'),
        i % labelEvery === 0 ? svg('text', { class: 'ax', x: cx, y: H - 6, 'text-anchor': 'middle' }, x.day.slice(5).replace('-', '/')) : null,
        svg('rect', { class: 'hit', x: L + slot * i, y: T0, width: slot, height: H - T0 - B }));
    }));
  chart.querySelectorAll('.hit').forEach((r, i) => {
    const show = () => {
      const x = days[i];
      tip.textContent = `${x.day} · Created ${x.created} · Closed ${x.closed}`;
      tip.hidden = false;
      tip.style.left = `${((L + slot * i + slot / 2) / W) * 100}%`;
      r.classList.add('on');
    };
    const hide = () => { tip.hidden = true; r.classList.remove('on'); };
    r.addEventListener('mouseenter', show); r.addEventListener('mouseleave', hide);
  });
  return h('div', { class: 'chart-wrap' }, chart, tip);
}

const table = (title, cols, rows, empty) => h('section', { class: 'card' }, h('h3', {}, title),
  rows.length ? h('div', { class: 'scroll' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, cols.map((c) => h('th', {}, c)))),
    h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, c))))))) : h('p', { class: 'muted' }, empty));

function agentTable(d) {
  return table('By agent', ['Agent', 'Replies', 'Closed', 'First response', 'AI checks', 'Sent despite warning', 'Satisfaction'],
    d.byAgent.map((a) => [a.name, String(a.replies), String(a.closed), dur(a.firstResponseMedianMinutes), String(a.qaChecks), String(a.qaOverrides),
      a.csatAvg === null ? '-' : `${a.csatAvg} / 5 (${a.csatCount})`]), 'No agent activity in this range.');
}
function storeTable(d) {
  return table(`By ${T().lower}`, [T().one, 'Created', 'First response'], d.byStore.map((s) => [s.name, String(s.created), dur(s.firstResponseMedianMinutes)]), 'Nothing yet.');
}
function channelTable(d) {
  const L = { email: 'Email', call: 'Call', chat: 'Chat', sms: 'SMS' };
  return table('By channel', ['Channel', 'Created'], d.byChannel.map((c) => [L[c.channel] || c.channel, String(c.created)]), 'Nothing yet.');
}
function csatList(d) {
  return h('section', { class: 'card' }, h('h3', {}, 'Latest customer ratings'),
    d.csat.recent.length ? h('ul', { class: 'ratings' }, d.csat.recent.map((r) => h('li', {},
      h('b', {}, `${r.rating} / 5`), ' ', h('a', { href: `#ticket-${r.ticketId}` }, r.subject || `Ticket ${r.ticketId}`),
      h('span', { class: 'muted' }, ` · ${r.customer || 'Customer'}${r.agent ? ` · handled by ${r.agent}` : ''}`),
      r.comment ? h('p', { class: 'quote' }, r.comment) : null)))
      : h('p', { class: 'muted' }, S.branding.csatEnabled ? 'No ratings in this range yet.' : 'Satisfaction surveys are off. An admin can turn them on in Settings.'));
}

// Chargeback results for the range, open cases now, and deadlines in the next 3 days.
function chargebackSection(d) {
  const x = d.disputes;
  if (!x) return null;
  const open = Object.entries(x.openByStatus);
  return h('section', { class: 'card' }, h('div', { class: 'row' }, h('h3', {}, 'Chargebacks'), h('span', { class: 'spacer' }), h('a', { class: 'btn', href: '#chargebacks' }, 'Open the case list')),
    h('div', { class: 'tiles' },
      tile('Cases opened', String(x.opened)),
      tile('Won', String(x.won), x.amountWon ? `${money(x.amountWon)} kept` : null),
      tile('Lost or refunded', String(x.lost + x.accepted), x.amountLost ? `${money(x.amountLost)} lost` : null),
      tile('Win rate', x.winRatePct === null ? '-' : `${x.winRatePct}%`, 'won ÷ (won + lost)'),
      tile('Open now', String(open.reduce((n, [, v]) => n + v, 0)), open.map(([k, v]) => `${v} ${statusLabel(k).toLowerCase()}`).join(' · ') || 'none')),
    x.dueSoon.length ? h('div', {}, h('h4', {}, 'Evidence due in the next 3 days'),
      h('ul', { class: 'ratings' }, x.dueSoon.map((c) => h('li', {}, h('b', {}, c.dueDate), ' ', h('a', { href: `#ticket-${c.ticketId}` }, c.subject || `Ticket ${c.ticketId}`),
        h('span', { class: 'muted' }, ` · ${statusLabel(c.status)} · ${money(c.amount, c.currency)}`))))) : null);
}
