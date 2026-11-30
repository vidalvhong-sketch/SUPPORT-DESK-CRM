import { api } from '../api.js';
import { h, mount } from '../dom.js';
import { S, T } from '../state.js';
import { statusLabel, money } from '../disputes.js';
import { fmtTotals, reasonLabel } from '../refunds.js';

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

const PRESETS = [['1', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['month', 'This month'], ['custom', 'Custom']];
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
  mount(body, tiles(d), volume(d), refundSection(d), chargebackSection(d), agentTable(d), statusTable(d), h('div', { class: 'grid2' }, storeTable(d), channelTable(d)), csatList(d));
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
      h('option', { value: '' }, T().all), S.stores.map((s) => h('option', { value: s.id, selected: String(s.id) === state.storeId }, s.name))),
    h('span', { class: 'spacer' }),
    h('a', { class: 'btn', href: '/api/reports.xlsx?' + new URLSearchParams({ from: state.from, to: state.to, tz: tz(), ...(state.storeId ? { storeId: state.storeId } : {}) }), download: `report_${state.from}_to_${state.to}.xlsx` }, 'Download (Excel)'));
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
// Customer satisfaction: stars overall and per agent, then every customer comment with filters.
const starText = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);
function csatList(d) {
  const c = d.csat;
  const sec = h('section', { class: 'card csat-report' }, h('h3', {}, 'Customer satisfaction (survey)'));
  if (!c.count) {
    sec.append(h('p', { class: 'muted' }, S.branding.csatEnabled ? 'No ratings in this range yet.' : 'Satisfaction surveys are off. An admin can turn them on in Settings → Company branding.'));
    return sec;
  }
  const comments = (c.byAgent || []).reduce((n, a) => n + a.comments, 0);
  const max = Math.max(1, ...Object.values(c.stars));
  const filter = { agentId: '', stars: new Set(), withComment: false };
  const listBox = h('div', {});
  const agentSel = h('select', { class: 'input', 'aria-label': 'Agent', onchange: () => { filter.agentId = agentSel.value; loadFeedback(true); } },
    h('option', { value: '' }, 'All agents'), (c.byAgent || []).filter((a) => a.id).map((a) => h('option', { value: a.id }, a.name)));
  const starBtns = [5, 4, 3, 2, 1].map((n) => h('button', { class: 'chip', type: 'button', 'aria-pressed': 'false', onclick: (e) => {
    if (filter.stars.has(n)) filter.stars.delete(n); else filter.stars.add(n);
    e.currentTarget.setAttribute('aria-pressed', String(filter.stars.has(n))); loadFeedback(true);
  } }, `${n}★`));
  const onlySaid = h('input', { type: 'checkbox', onchange: () => { filter.withComment = onlySaid.checked; loadFeedback(true); } });

  let page = 1; let shown = [];
  async function loadFeedback(reset) {
    if (reset) { page = 1; shown = []; }
    const params = new URLSearchParams({ from: d.range.from, to: d.range.to, tz: d.range.tz, page: String(page), pageSize: '50',
      ...(d.range.storeId ? { storeId: d.range.storeId } : {}), ...(filter.agentId ? { agentId: filter.agentId } : {}),
      ...(filter.stars.size ? { stars: [...filter.stars].join(',') } : {}), ...(filter.withComment ? { withComment: 'true' } : {}) });
    let r;
    try { r = await api('GET', `/api/reports/feedback?${params}`); } catch { mount(listBox, h('p', { class: 'error' }, 'Could not load the feedback.')); return; }
    shown = shown.concat(r.items);
    mount(listBox,
      h('p', { class: 'muted' }, `${r.total} rating${r.total === 1 ? '' : 's'} match.`),
      shown.length ? h('ul', { class: 'feedback' }, shown.map((x) => h('li', { class: `fb s${x.rating}` },
        h('div', { class: 'row' }, h('span', { class: 'stars', 'aria-label': `${x.rating} out of 5 stars` }, starText(x.rating)),
          h('a', { href: `#ticket-${x.ticketId}` }, x.subject || `Ticket ${x.ticketId}`)),
        x.comment ? h('p', { class: 'quote' }, `“${x.comment}”`) : h('p', { class: 'muted' }, 'No comment.'),
        h('div', { class: 'muted' }, [x.customer || 'Customer', x.agent ? `handled by ${x.agent}` : 'no agent', x.store, new Date(x.answeredAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })].filter(Boolean).join(' · '))))) : null,
      shown.length < r.total ? h('button', { class: 'btn', type: 'button', onclick: () => { page += 1; loadFeedback(false); } }, `Show more (${r.total - shown.length} left)`) : null);
  }

  sec.append(
    h('div', { class: 'tiles' },
      tile('Average rating', `${c.average} ★`, 'out of 5'),
      tile('Ratings', String(c.count)),
      tile('Happy customers', `${c.satisfiedPct}%`, 'gave 4 or 5 stars'),
      tile('Written comments', String(comments))),
    h('div', {},
      h('div', {}, h('h4', {}, 'Stars given'),
        h('div', { class: 'starbars viz-root' }, [5, 4, 3, 2, 1].map((n) => h('div', { class: 'starbar' },
          h('span', { class: 'sl' }, `${n}★`),
          h('span', { class: 'track' }, ((el) => { el.style.width = `${(c.stars[n] / max) * 100}%`; return el; })(h('span', { class: 'fill' }))),
          h('span', { class: 'sv' }, `${c.stars[n]} (${Math.round((c.stars[n] / c.count) * 100)}%)`))))),
      h('div', {}, h('h4', {}, 'By agent'),
        h('div', { class: 'scroll' }, h('table', { class: 'tbl' },
          h('thead', {}, h('tr', {}, ['Agent', 'Avg', 'Ratings', 'Happy', '5★', '4★', '3★', '2★', '1★', ''].map((x) => h('th', {}, x)))),
          h('tbody', {}, c.byAgent.map((a) => h('tr', {}, h('td', {}, a.name), h('td', {}, h('b', {}, `${a.average}`)), h('td', {}, String(a.count)), h('td', {}, `${a.happyPct}%`),
            [5, 4, 3, 2, 1].map((n) => h('td', { class: n <= 2 && a.stars[n] ? 'low' : '' }, String(a.stars[n]))),
            h('td', {}, a.id ? h('button', { class: 'btn small', type: 'button', onclick: () => { agentSel.value = String(a.id); filter.agentId = String(a.id); loadFeedback(true); listBox.scrollIntoView({ behavior: 'smooth' }); } }, 'Feedback') : null)))))))),
    h('h4', {}, 'Customer feedback'),
    h('div', { class: 'row filters' }, agentSel, h('span', { class: 'muted' }, 'Stars:'), ...starBtns, h('label', { class: 'row' }, onlySaid, 'Only with a comment')),
    listBox);
  loadFeedback(true);
  return sec;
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
      tile('Pending amount', money(x.amountPending), 'disputed, still open'),
      tile('Win rate', x.winRatePct === null ? '-' : `${x.winRatePct}%`, 'won ÷ (won + lost)'),
      tile('Open now', String(open.reduce((n, [, v]) => n + v, 0)), open.map(([k, v]) => `${v} ${statusLabel(k).toLowerCase()}`).join(' · ') || 'none')),
    x.dueSoon.length ? h('div', {}, h('h4', {}, 'Evidence due in the next 3 days'),
      h('ul', { class: 'ratings' }, x.dueSoon.map((c) => h('li', {}, h('b', {}, c.dueDate), ' ', h('a', { href: `#ticket-${c.ticketId}` }, c.subject || `Ticket ${c.ticketId}`),
        h('span', { class: 'muted' }, ` · ${statusLabel(c.status)} · ${money(c.amount, c.currency)}`))))) : null);
}

// Refunds logged on tickets: today, the range, per day (chart + table), per agent / store / reason.
function refundSection(d) {
  const x = d.refunds;
  if (!x) return null;
  const main = Object.entries(x.total).sort((a, b) => b[1] - a[1])[0]?.[0] || 'USD';
  const days = d.daily.map((dd) => ({ day: dd.day, v: (x.daily.find((r) => r.day === dd.day && r.currency === main) || {}).amount || 0,
    n: (x.daily.find((r) => r.day === dd.day && r.currency === main) || {}).count || 0 }));
  const wrap = h('section', { class: 'card viz-root' });
  const toggle = h('button', { class: 'btn', type: 'button' });
  const area = h('div', {});
  let asTable = false;
  const draw = () => {
    toggle.textContent = asTable ? 'Show as chart' : 'Show as table';
    mount(area, asTable
      ? h('div', { class: 'scroll' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, 'Day'), h('th', {}, `Refunded (${main})`), h('th', {}, 'Refunds'))),
        h('tbody', {}, days.map((r) => h('tr', {}, h('td', {}, r.day), h('td', {}, r.v.toFixed(2)), h('td', {}, String(r.n)))))))
      : singleBars(days, main));
  };
  toggle.onclick = () => { asTable = !asTable; draw(); };
  draw();
  const table = (title, cols, rows) => h('div', {}, h('h4', {}, title), rows.length ? h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, cols.map((c) => h('th', {}, c)))),
    h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, c)))))) : h('p', { class: 'muted' }, 'None.'));
  mount(wrap,
    h('div', { class: 'row' }, h('h3', {}, 'Refunds'), h('span', { class: 'spacer' }), toggle),
    h('div', { class: 'tiles' },
      tile('Refunded today', fmtTotals(x.today)),
      tile('Refunded in range', fmtTotals(x.total), `${x.count} refund${x.count === 1 ? '' : 's'}`),
      tile('Store credit in range', fmtTotals(x.storeCredit), 'not money back')),
    h('h4', {}, `Refunded per day (${main})`), area,
    h('div', { class: 'grid3' },
      table('By agent', ['Agent', 'Amount', 'Refunds'], x.byAgent.map((r) => [r.name || 'Agent', `${r.amount.toFixed(2)} ${r.currency}`, String(r.count)])),
      table(`By ${T().lower}`, [T().one, 'Amount', 'Refunds'], x.byStore.map((r) => [r.name || '-', `${r.amount.toFixed(2)} ${r.currency}`, String(r.count)])),
      table('By reason', ['Reason', 'Amount', 'Refunds'], x.byReason.map((r) => [reasonLabel(r.reason), `${r.amount.toFixed(2)} ${r.currency}`, String(r.count)]))));
  return wrap;
}

// One series per day: thin bars, rounded tops, hover shows the day's total.
function singleBars(days, currency) {
  const W = 760; const H = 180; const L = 44; const B = 24; const T0 = 8;
  const max = Math.max(1, ...days.map((x) => x.v));
  const step = niceStep(max / 4); const top = step * 4;
  const slot = (W - L) / Math.max(1, days.length);
  const bw = Math.max(2, Math.min(18, slot - 4));
  const y = (v) => T0 + (H - T0 - B) * (1 - v / top);
  const tip = h('div', { class: 'tip', hidden: true, role: 'status' });
  const labelEvery = Math.ceil(days.length / 8);
  const chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': `Refunded per day in ${currency}` },
    [0, 1, 2, 3, 4].map((i) => svg('g', {}, svg('line', { class: 'grid', x1: L, x2: W, y1: y(step * i), y2: y(step * i) }),
      svg('text', { class: 'ax', x: L - 6, y: y(step * i) + 4, 'text-anchor': 'end' }, fmtAxis(step * i)))),
    days.map((x, i) => {
      const cx = L + slot * i + slot / 2; const x0 = cx - bw / 2;
      const yt = y(x.v); const hgt = H - B - yt; const r = Math.min(4, bw / 2, hgt);
      return svg('g', {},
        x.v ? svg('path', { class: 's1', d: `M${x0},${H - B} V${yt + r} Q${x0},${yt} ${x0 + r},${yt} H${x0 + bw - r} Q${x0 + bw},${yt} ${x0 + bw},${yt + r} V${H - B} Z` }) : null,
        i % labelEvery === 0 ? svg('text', { class: 'ax', x: cx, y: H - 6, 'text-anchor': 'middle' }, x.day.slice(5).replace('-', '/')) : null,
        svg('rect', { class: 'hit', x: L + slot * i, y: T0, width: slot, height: H - T0 - B }));
    }));
  chart.querySelectorAll('.hit').forEach((r, i) => {
    r.addEventListener('mouseenter', () => { const x = days[i]; tip.textContent = `${x.day} · ${x.v.toFixed(2)} ${currency} · ${x.n} refund${x.n === 1 ? '' : 's'}`; tip.hidden = false; tip.style.left = `${((L + slot * i + slot / 2) / W) * 100}%`; r.classList.add('on'); });
    r.addEventListener('mouseleave', () => { tip.hidden = true; r.classList.remove('on'); });
  });
  return h('div', { class: 'chart-wrap' }, chart, tip);
}
function niceStep(raw) {
  if (raw <= 1) return 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw);
}
const fmtAxis = (v) => (v >= 1000 ? `${(v / 1000).toFixed(v % 1000 ? 1 : 0)}k` : String(Math.round(v)));

// Time each person spent in each status during the range (only while their desk was open).
function statusTable(d) {
  const cols = [['online', 'Online'], ['break', 'Break'], ['meeting', 'Meeting'], ['unavailable', 'Unavailable'], ['back_office', 'Back office']];
  const hm = (m) => (m ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : '-');
  return table('Time in each status', ['Person', ...cols.map(([, l]) => l), 'Total'],
    (d.statusTime || []).map((x) => [x.name, ...cols.map(([k]) => hm(x.minutes[k])), hm(Object.values(x.minutes).reduce((a, b) => a + b, 0))]),
    'No status time in this range yet.');
}
