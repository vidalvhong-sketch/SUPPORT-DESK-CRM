export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  append(el, children);
  return el;
}
function append(el, kids) {
  for (const c of kids) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else if (typeof c === 'object' && c.nodeType) el.appendChild(c);
    else el.appendChild(document.createTextNode(String(c)));
  }
}
export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
export function mount(el, ...kids) { clear(el); append(el, kids); return el; }
export const ago = (d) => {
  if (!d) return '';
  const m = Math.round((Date.now() - new Date(d).getTime()) / 60000);
  if (m < 1) return 'now'; if (m < 60) return m + 'm';
  const hh = Math.round(m / 60); if (hh < 24) return hh + 'h';
  const dd = Math.round(hh / 24); return dd < 30 ? dd + 'd' : new Date(d).toLocaleDateString();
};
export const when = (d) => (d ? new Date(d).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');

// Same tag → same colour everywhere (8 colours).
export function tagColor(tag) { let n = 0; for (const c of String(tag)) n = (n * 31 + c.charCodeAt(0)) >>> 0; return 'c' + (n % 8); }

// Turns https:// links in plain text into clickable links (new tab). Everything else stays text, so nothing in an email can run.
export function linkify(text) {
  const out = [];
  const s = String(text ?? '');
  const re = /https:\/\/[^\s<>"']+/g;
  let last = 0; let m;
  while ((m = re.exec(s))) {
    let url = m[0];
    const trail = url.match(/[.,;:!?)\]]+$/);
    if (trail) url = url.slice(0, -trail[0].length);
    if (m.index > last) out.push(s.slice(last, m.index));
    out.push(h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, url));
    last = m.index + url.length;
    re.lastIndex = last;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

// Splits an email into the new text and the quoted history underneath it ("On … wrote:", "> " lines,
// Outlook "From:/Sent:" blocks, forwarded/original-message markers). Never hides the whole message.
const QUOTE_STARTS = [
  /^On\b[^\n]{0,300}?(?:\n[^\n]{0,300}?){0,2}wrote:[ \t]*$/m, // Gmail/Apple, may wrap over a few lines
  /^>/m, // plain quoted lines
  /^-{2,}[ \t]*(?:Original Message|Forwarded message)[ \t]*-{2,}/mi,
  /^_{10,}[ \t]*$/m, // Outlook separator line
  /^From:[^\n]*\n(?:Sent|Date):/m, // Outlook header block
];
export function splitQuoted(text) {
  const s = String(text ?? '').replace(/\r\n/g, '\n');
  let cut = -1;
  for (const re of QUOTE_STARTS) {
    const m = re.exec(s);
    if (m && (cut === -1 || m.index < cut)) cut = m.index;
  }
  if (cut === -1) return { main: s, quoted: '' };
  const main = s.slice(0, cut).trim();
  if (!main) return { main: s, quoted: '' };
  return { main, quoted: s.slice(cut).trim() };
}
