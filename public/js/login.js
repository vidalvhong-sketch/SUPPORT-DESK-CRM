import { api } from './api.js';
import { h, mount } from './dom.js';
import { applyBranding } from './prefs.js';

const step = document.getElementById('login-step');
const err = document.getElementById('login-error');
const hint = document.getElementById('login-hint');
const show = (m) => { err.textContent = m || ''; };

function codeForm(qr) {
  const input = h('input', { class: 'input', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', placeholder: '6-digit code', 'aria-label': 'Authenticator code' });
  const submit = async (e) => {
    e.preventDefault(); show('');
    try { await api('POST', '/auth/2fa/verify', { code: input.value }, { noRedirect: true }); location.href = '/'; }
    catch (x) { show(x.message === 'locked' ? 'Too many tries. Wait 10 minutes.' : 'That code is not right. Try the newest one.'); }
  };
  hint.textContent = qr ? 'Scan this QR code with Google Authenticator or a similar app, then enter the 6-digit code.' : 'Enter the 6-digit code from your authenticator app.';
  mount(step, qr ? h('img', { class: 'qr', src: qr, alt: 'Authenticator QR code' }) : null,
    h('form', { onsubmit: submit, class: 'row' }, input, h('button', { class: 'btn primary', type: 'submit' }, 'Verify')));
  input.focus();
}

async function onCredential(resp) {
  show('');
  try {
    const r = await api('POST', '/auth/google', { credential: resp.credential }, { noRedirect: true });
    if (!r.needs2fa) { location.href = '/'; return; }
    if (r.enrolled) return codeForm(null);
    const setup = await api('POST', '/auth/2fa/setup', {}, { noRedirect: true });
    codeForm(setup.qrDataUrl);
  } catch (x) {
    show(x.message === 'not_approved' ? 'This Google account is not on the approved list. Ask an admin to add you.' : 'Sign-in failed. Try again.');
  }
}

async function boot() {
  applyBranding(await api('GET', '/api/branding', undefined, { noRedirect: true }));
  const cfg = await api('GET', '/auth/config', undefined, { noRedirect: true });
  try {
    const me = await api('GET', '/auth/me', undefined, { noRedirect: true });
    if (me.twoFactorOk) { location.href = '/'; return; }
    if (me.twoFactorRequired) return codeForm(me.enrolled ? null : (await api('POST', '/auth/2fa/setup', {}, { noRedirect: true })).qrDataUrl);
  } catch { /* not signed in */ }
  const holder = h('div', { id: 'gsi' });
  mount(step, holder);
  const start = () => {
    if (!window.google?.accounts?.id) return setTimeout(start, 200);
    window.google.accounts.id.initialize({ client_id: cfg.googleClientId, callback: onCredential });
    window.google.accounts.id.renderButton(holder, { theme: 'outline', size: 'large', text: 'signin_with' });
  };
  if (!cfg.googleClientId) show('Google sign-in is not configured yet.'); else start();
}
boot();
