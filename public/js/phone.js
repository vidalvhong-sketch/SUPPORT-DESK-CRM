import { api } from './api.js';
import { h } from './dom.js';
import { toast } from './state.js';

// The browser phone (Telnyx): incoming calls ring here for Online agents; "Call customer" on a ticket dials out.
// Off (nothing shown) until Telnyx is set up on the server.
let client = null;
let bar = null;
let current = null; // { call, ticketId, startedAt, outbound, logged }
let timer = null;
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function loadSdk() {
  if (window.TelnyxWebRTC) return Promise.resolve(window.TelnyxWebRTC);
  return new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = '/vendor/telnyx-webrtc.js';
    s.onload = () => ok(window.TelnyxWebRTC);
    s.onerror = fail;
    document.head.append(s);
  });
}

const headerTicket = (call) => {
  const hs = call?.options?.customHeaders || [];
  const v = hs.find((x) => String(x.name).toLowerCase() === 'x-desk-ticket')?.value;
  return v ? Number(v) : null;
};

function btn(label, onclick, cls = 'btn') { return h('button', { type: 'button', class: cls, onclick }, label); }

function render() {
  if (!bar) return;
  clearInterval(timer);
  if (!current) { bar.hidden = true; bar.replaceChildren(); return; }
  const { call } = current;
  const who = current.outbound ? current.number : (call.options?.remoteCallerNumber || call.options?.callerNumber || 'Unknown caller');
  const open = current.ticketId ? h('a', { href: `#ticket-${current.ticketId}`, class: 'phone-ticket' }, 'Open ticket') : null;
  bar.hidden = false;
  if (call.state === 'ringing' && !current.outbound) {
    bar.className = 'phone-bar ringing';
    bar.replaceChildren(h('span', { class: 'phone-ico', 'aria-hidden': 'true' }, '📞'), h('strong', {}, `Incoming call · ${who}`), open,
      h('span', { class: 'phone-actions' }, btn('Answer', () => { if (current?.ticketId) location.hash = `#ticket-${current.ticketId}`; call.answer(); }, 'btn primary'), btn('Decline', () => call.hangup(), 'btn danger')));
    return;
  }
  const time = h('span', { class: 'phone-time' }, current.startedAt ? mmss((Date.now() - current.startedAt) / 1000) : 'Calling…');
  const label = call.state === 'held' ? 'On hold' : call.state === 'active' ? 'On a call' : 'Calling';
  bar.className = `phone-bar live ${call.state}`;
  const muted = !!current.muted;
  bar.replaceChildren(h('span', { class: 'phone-ico', 'aria-hidden': 'true' }, '🎧'), h('strong', {}, `${label} · ${who}`), time, open,
    h('span', { class: 'phone-actions' },
      btn(muted ? 'Unmute' : 'Mute', () => { muted ? call.unmuteAudio() : call.muteAudio(); current.muted = !muted; render(); }),
      btn(call.state === 'held' ? 'Resume' : 'Hold', () => (call.state === 'held' ? call.unhold() : call.hold())),
      btn('Hang up', () => call.hangup(), 'btn danger')));
  if (current.startedAt) timer = setInterval(() => { time.textContent = mmss((Date.now() - current.startedAt) / 1000); }, 1000);
}

async function ended() {
  const c = current;
  current = null;
  render();
  if (c?.outbound && c.ticketId && !c.logged) {
    c.logged = true;
    const seconds = c.startedAt ? Math.round((Date.now() - c.startedAt) / 1000) : 0;
    try { await api('POST', `/api/tickets/${c.ticketId}/call-log`, { seconds, answered: !!c.startedAt }); } catch { /* the call itself still happened; the note is a convenience */ }
  }
}

function onUpdate(call) {
  if (!current || current.call.id !== call.id) {
    if (current && !['hangup', 'destroy', 'purge'].includes(call.state)) { if (call.direction === 'inbound') call.hangup(); return; } // already on a call
    if (['hangup', 'destroy', 'purge'].includes(call.state)) return;
    current = { call, ticketId: headerTicket(call), outbound: call.direction !== 'inbound' };
  }
  if (call.state === 'active' && !current.startedAt) current.startedAt = Date.now();
  if (['hangup', 'destroy', 'purge'].includes(call.state)) return ended();
  render();
}

export function placeCall({ ticketId, to, from }) {
  if (!client) { toast('The phone isn’t connected yet. Refresh the page and try again.'); return; }
  if (current) { toast('Finish the current call first.'); return; }
  const call = client.newCall({ destinationNumber: to, callerNumber: from, audio: true, video: false });
  current = { call, ticketId, outbound: true, number: to };
  render();
}

export async function startPhone(slot) {
  let token;
  try { token = (await api('GET', '/api/phone/token', undefined, { noRedirect: true })).token; } catch { return; } // phone not set up, or not an agent
  if (!token) return;
  bar = h('div', { class: 'phone-bar', role: 'region', 'aria-label': 'Phone', 'aria-live': 'polite', hidden: true });
  const audio = h('audio', { autoplay: true, hidden: true });
  slot.replaceChildren(bar, audio);
  document.body.classList.add('has-phone');
  window.addEventListener('desk:call', (e) => placeCall(e.detail));
  connect(token, audio); // in the background: the desk shouldn't wait for the phone line
}

async function connect(token, audio) {
  try {
    const { TelnyxRTC } = await loadSdk();
    client = new TelnyxRTC({ login_token: token });
    client.remoteElement = audio;
    client.on('telnyx.notification', (n) => { if (n.type === 'callUpdate' && n.call) onUpdate(n.call); });
    client.on('telnyx.error', () => toast('The phone lost its connection. Refresh the page to reconnect.'));
    client.connect();
  } catch { toast('The phone could not start in this browser.'); }
}
