// Support Desk chat bubble. Add to a store's website with:
//   <script src="https://YOUR-DESK/chat/widget.js" data-key="STORE_CHAT_KEY" async></script>
// Everything lives in a shadow root, so the store's theme styles can't break it (and it can't break the theme).
(function () {
  if (window.__sdChat) return;
  window.__sdChat = true;
  const me = document.currentScript || document.querySelector('script[src*="/chat/widget.js"][data-key]');
  if (!me) return;
  const KEY = me.getAttribute('data-key');
  const BASE = new URL(me.src).origin;
  const API = BASE + '/chat/api';
  const store = (() => { try { return window.localStorage; } catch { return null; } })();
  const TOKEN_KEY = 'sd-chat-' + KEY;
  const SEEN_KEY = 'sd-chat-seen-' + KEY;
  const get = (k) => { try { return store?.getItem(k) || null; } catch { return null; } };
  const set = (k, v) => { try { store?.setItem(k, v); } catch { /* private mode */ } };

  let cfg = null; let token = get(TOKEN_KEY); let last = 0; let open = false; let timer = null; let lastSeenAgent = Number(get(SEEN_KEY)) || 0;

  const host = document.createElement('div');
  host.id = 'sd-chat';
  const root = host.attachShadow({ mode: 'open' });
  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'text') e.textContent = v; else e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c !== null && c !== undefined) e.append(c.nodeType ? c : document.createTextNode(String(c)));
    return e;
  };
  const css = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; }
    .bubble { position: fixed; right: 20px; bottom: 20px; width: 58px; height: 58px; border-radius: 50%; border: 0; cursor: pointer; background: var(--c); color: #fff;
      box-shadow: 0 6px 20px rgba(0,0,0,.25); display: grid; place-items: center; z-index: 2147483000; }
    .bubble svg { width: 28px; height: 28px; }
    .dot { position: absolute; top: 4px; right: 4px; width: 14px; height: 14px; border-radius: 50%; background: #E5484D; border: 2px solid #fff; }
    .panel { position: fixed; right: 20px; bottom: 90px; width: 360px; max-width: calc(100vw - 24px); height: 520px; max-height: calc(100vh - 110px); background: #fff; color: #1d2433;
      border-radius: 14px; box-shadow: 0 12px 40px rgba(0,0,0,.25); display: flex; flex-direction: column; overflow: hidden; z-index: 2147483000; font-size: 14px; }
    .panel[hidden] { display: none; }
    header { background: var(--c); color: #fff; padding: 14px 16px; display: flex; align-items: center; gap: 8px; }
    header b { font-size: 16px; flex: 1; }
    header .st { font-size: 12px; opacity: .95; display: flex; align-items: center; gap: 6px; }
    header .st i { width: 8px; height: 8px; border-radius: 50%; background: #9aa3ad; display: inline-block; }
    header .st.on i { background: #4ADE80; }
    .x { background: none; border: 0; color: #fff; font-size: 22px; line-height: 1; cursor: pointer; padding: 0 2px; }
    .body { flex: 1; overflow-y: auto; padding: 14px; background: #f5f7fa; display: flex; flex-direction: column; gap: 8px; }
    .greet { background: #fff; border-radius: 10px; padding: 10px 12px; border: 1px solid #e5e9ef; }
    form.start { display: grid; gap: 8px; }
    label { display: grid; gap: 4px; font-size: 12px; color: #4b5563; }
    input, textarea { width: 100%; border: 1px solid #d0d6de; border-radius: 8px; padding: 9px 10px; font-size: 14px; color: #1d2433; background: #fff; }
    textarea { resize: none; min-height: 70px; }
    input:focus, textarea:focus, button:focus-visible { outline: 2px solid var(--c); outline-offset: 1px; }
    .go { background: var(--c); color: #fff; border: 0; border-radius: 8px; padding: 10px 14px; font-weight: 600; cursor: pointer; font-size: 14px; }
    .go[disabled] { opacity: .6; cursor: default; }
    .hp { position: absolute; left: -9999px; width: 1px; height: 1px; overflow: hidden; }
    .m { max-width: 82%; padding: 8px 11px; border-radius: 12px; white-space: pre-wrap; word-wrap: break-word; line-height: 1.4; }
    .m.you { align-self: flex-end; background: var(--c); color: #fff; border-bottom-right-radius: 4px; }
    .m.agent { align-self: flex-start; background: #fff; border: 1px solid #e5e9ef; border-bottom-left-radius: 4px; }
    .m .who { display: block; font-size: 11px; font-weight: 600; color: #6b7280; margin-bottom: 2px; }
    .note { font-size: 12px; color: #6b7280; text-align: center; }
    .err { color: #B42318; font-size: 12px; }
    form.send { display: flex; gap: 8px; padding: 10px; border-top: 1px solid #e5e9ef; background: #fff; }
    form.send textarea { min-height: 40px; height: 40px; }
    .pow { font-size: 10px; color: #9aa3ad; text-align: center; padding: 0 0 6px; background: #fff; }
  `;
  const icon = () => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = '<path fill="currentColor" d="M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8l-4 4V6a2 2 0 0 1 2-2z"/>'; return s; };

  const dot = el('span', { class: 'dot', hidden: true });
  const bubble = el('button', { class: 'bubble', type: 'button', 'aria-label': 'Chat with us', 'aria-expanded': 'false', onclick: () => toggle() }, icon(), dot);
  const status = el('span', { class: 'st' }, el('i'), el('span'));
  const body = el('div', { class: 'body', role: 'log', 'aria-live': 'polite' });
  const foot = el('div');
  const panel = el('section', { class: 'panel', hidden: true, role: 'dialog', 'aria-label': 'Chat' },
    el('header', {}, el('b', { class: 'title' }), status, el('button', { class: 'x', type: 'button', 'aria-label': 'Close chat', onclick: () => toggle(false) }, '×')),
    body, foot);
  root.append(el('style', { text: css }), panel, bubble);

  const setStatus = (online) => {
    status.className = 'st' + (online ? ' on' : '');
    status.lastChild.textContent = online ? 'We’re online' : 'Leave a message, we reply by email';
  };
  const say = (m) => body.append(el('div', { class: 'm ' + m.from }, m.from === 'agent' ? el('span', { class: 'who' }, m.name || 'Support') : null, m.text));
  const scroll = () => { body.scrollTop = body.scrollHeight; };

  async function call(method, path, data) {
    const r = await fetch(API + path, { method, headers: data ? { 'Content-Type': 'application/json' } : {}, body: data ? JSON.stringify(data) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || 'error'); e.status = r.status; e.data = j; throw e; }
    return j;
  }

  function startForm() {
    const name = el('input', { 'aria-label': 'Your name', autocomplete: 'name', maxlength: '80', placeholder: 'Name' });
    const email = el('input', { 'aria-label': 'Your email', type: 'email', autocomplete: 'email', placeholder: cfg.online ? 'Email (so we can follow up)' : 'Email (we reply here)', required: !cfg.online });
    const msg = el('textarea', { 'aria-label': 'Your message', maxlength: '2000', placeholder: 'How can we help?', required: true });
    const hp = el('input', { class: 'hp', name: 'website', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true' });
    const err = el('div', { class: 'err', role: 'alert' });
    const go = el('button', { class: 'go', type: 'submit' }, 'Start chat');
    const f = el('form', { class: 'start', onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      if (!msg.value.trim()) { msg.focus(); return; }
      go.disabled = true;
      try {
        const r = await call('POST', '/start', { key: KEY, name: name.value, email: email.value, message: msg.value, website: hp.value, page: location.href });
        token = r.token; set(TOKEN_KEY, token);
        body.replaceChildren(); last = 0; chatView(); await poll(); schedule();
      } catch (x) {
        err.textContent = x.data?.field === 'email' ? 'Please add your email so we can reply.' : x.status === 429 ? 'Please wait a moment and try again.' : 'Could not send. Please try again.';
        go.disabled = false;
      }
    } }, el('label', {}, 'Name', name), el('label', {}, 'Email', email), el('label', {}, 'Message', msg), hp, err, go);
    body.replaceChildren(cfg.greeting ? el('div', { class: 'greet' }, cfg.greeting) : null, f);
    foot.replaceChildren(el('div', { class: 'pow' }, 'Replies come from our support team'));
  }

  function chatView() {
    const ta = el('textarea', { 'aria-label': 'Type a message', maxlength: '2000', placeholder: 'Type a message…' });
    const send = el('button', { class: 'go', type: 'submit' }, 'Send');
    const f = el('form', { class: 'send', onsubmit: async (e) => {
      e.preventDefault();
      const text = ta.value.trim(); if (!text) return;
      send.disabled = true;
      try { await call('POST', '/messages', { token, text }); ta.value = ''; await poll(); }
      catch (x) { if (x.status === 404) { reset(); return; } body.append(el('div', { class: 'note' }, x.status === 429 ? 'Slow down a little, please.' : 'Not sent. Try again.')); }
      send.disabled = false; ta.focus();
    } }, ta, send);
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); f.requestSubmit(); } });
    foot.replaceChildren(f);
    if (!cfg.online) body.prepend(el('div', { class: 'note' }, 'We’re away right now. We’ll answer here and by email.'));
  }

  function reset() { token = null; set(TOKEN_KEY, ''); startForm(); }

  async function poll() {
    if (!token) return;
    let r;
    try { r = await call('GET', `/messages?token=${encodeURIComponent(token)}&after=${last}`); }
    catch (x) { if (x.status === 404) reset(); return; }
    setStatus(r.online);
    for (const m of r.messages) {
      say(m); last = m.id;
      if (m.from === 'agent' && m.id > lastSeenAgent) { if (open) { lastSeenAgent = m.id; set(SEEN_KEY, String(m.id)); } else dot.hidden = false; }
    }
    if (r.messages.length) scroll();
  }

  function schedule() {
    clearTimeout(timer);
    if (!token) return;
    timer = setTimeout(async () => { await poll(); schedule(); }, open ? 4000 : 20000);
  }

  function toggle(force) {
    open = force === undefined ? !open : force;
    panel.hidden = !open;
    bubble.setAttribute('aria-expanded', String(open));
    if (open) { dot.hidden = true; if (last > lastSeenAgent) { lastSeenAgent = last; set(SEEN_KEY, String(last)); } setTimeout(() => (root.querySelector('textarea, input:not(.hp)') || bubble).focus(), 50); scroll(); }
    schedule();
  }

  async function boot() {
    try { cfg = await call('GET', '/config?key=' + encodeURIComponent(KEY)); } catch { return; } // chat off or wrong key: show nothing
    host.style.setProperty('--c', /^#[0-9a-f]{6}$/i.test(cfg.color) ? cfg.color : '#0E7C66');
    panel.querySelector('.title').textContent = cfg.store;
    setStatus(cfg.online);
    (document.body || document.documentElement).append(host);
    if (token) { chatView(); await poll(); } else startForm();
    schedule();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
}());
