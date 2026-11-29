import { api } from '../api.js';
import { h, mount, when } from '../dom.js';
import { S, toast, errText } from '../state.js';
import { reloadBasics } from '../app.js';

const field = (label, el) => h('label', { class: 'field' }, label, el);

export async function renderIntegrations() {
  const main = document.getElementById('main');
  if (S.me.role !== 'admin') { mount(main, h('div', { class: 'empty' }, 'Only admins can manage integrations.')); return; }
  const page = h('div', { class: 'page' });
  mount(main, page);
  const { inboxes } = await api('GET', '/api/inboxes');
  const inboxFor = (id) => inboxes.find((i) => i.storeId === id);
  mount(page,
    h('section', {}, h('h2', {}, 'Stores'), h('p', { class: 'muted' }, 'Each store connects its Shopify admin (read-only) and one support inbox.'),
      S.stores.length ? S.stores.map((s) => storeCard(s, inboxFor(s.id))) : h('p', { class: 'muted' }, 'No stores yet.')),
    addStore(),
    h('section', {}, h('h2', {}, 'Coming in the next phase'), h('p', { class: 'muted' }, 'Twilio phone, Outlook sign-in, Chargeblast alerts, Slack and webhooks for Zapier.')));
}

function storeCard(s, inbox) {
  const result = h('span', { class: 'muted' });
  const test = h('button', { class: 'btn', type: 'button', onclick: async () => {
    result.textContent = 'Testing…';
    const r = await api('POST', `/api/stores/${s.id}/test`);
    result.textContent = r.ok ? `Connected to ${r.shopName}` : `Failed: ${r.error}`;
  } }, 'Test Shopify');
  const imapBox = h('div', {});
  return h('div', { class: 'card' },
    h('div', { class: 'row' }, h('h3', {}, s.name), h('span', { class: 'muted' }, s.shopDomain), h('span', { class: 'spacer' }), test,
      h('button', { class: 'btn', type: 'button', onclick: async (e) => {
        const b = e.currentTarget;
        if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Click again to remove'; setTimeout(() => { b.dataset.armed = ''; b.textContent = 'Remove'; }, 4000); return; }
        try { await api('DELETE', `/api/stores/${s.id}`); await reloadBasics(); renderIntegrations(); } catch (x) { toast('This store has tickets, so it cannot be removed.'); }
      } }, 'Remove')),
    result,
    h('div', {}, h('b', {}, 'Support inbox: '), inbox ? `${inbox.address} (${inbox.provider === 'google' ? 'Google' : 'IMAP/SMTP'})` : 'not connected',
      inbox?.lastError ? h('p', { class: 'error' }, `Last sync error: ${inbox.lastError}`) : inbox?.lastSyncAt ? h('span', { class: 'muted' }, ` · synced ${when(inbox.lastSyncAt)}`) : null),
    h('div', { class: 'row' },
      h('a', { class: 'btn', href: `/auth/google-mail/start?storeId=${s.id}` }, inbox?.provider === 'google' ? 'Reconnect Google' : 'Connect Google mail'),
      h('button', { class: 'btn', type: 'button', onclick: () => mount(imapBox, imapForm(s)) }, 'Use Zoho / other (IMAP)')),
    imapBox);
}

function imapForm(s) {
  const f = {
    address: h('input', { class: 'input', type: 'email', required: true }), username: h('input', { class: 'input', required: true }),
    password: h('input', { class: 'input', type: 'password', required: true, autocomplete: 'new-password' }),
    imapHost: h('input', { class: 'input', required: true, placeholder: 'imap.zoho.com' }), imapPort: h('input', { class: 'input', value: '993', inputmode: 'numeric' }),
    smtpHost: h('input', { class: 'input', required: true, placeholder: 'smtp.zoho.com' }), smtpPort: h('input', { class: 'input', value: '465', inputmode: 'numeric' }),
  };
  return h('form', { class: 'card', onsubmit: async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/inboxes/imap', { storeId: s.id, ...Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value])) }); toast('Inbox connected.'); renderIntegrations(); }
    catch (x) { toast(errText(x)); }
  } }, h('div', { class: 'grid2' }, field('Inbox address', f.address), field('Username', f.username), field('App password', f.password),
    field('IMAP server', f.imapHost), field('IMAP port', f.imapPort), field('SMTP server', f.smtpHost), field('SMTP port', f.smtpPort)),
  h('button', { class: 'btn primary', type: 'submit' }, 'Test and connect'));
}

function addStore() {
  const f = { name: h('input', { class: 'input', required: true }), shopDomain: h('input', { class: 'input', required: true, placeholder: 'yourstore.myshopify.com' }),
    shopifyToken: h('input', { class: 'input', type: 'password', required: true, placeholder: 'shpat_…', autocomplete: 'off' }), signature: h('textarea', { class: 'input', placeholder: 'Email signature for this store' }) };
  return h('form', { onsubmit: async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/stores', Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value]))); await reloadBasics(); toast('Store added.'); renderIntegrations(); }
    catch (x) { toast(x.data?.field === 'shopDomain' ? 'Use the store’s .myshopify.com address.' : errText(x)); }
  } }, h('section', {}, h('h2', {}, 'Add a store'),
    h('div', { class: 'grid2' }, h('label', { class: 'field' }, 'Store name', f.name), h('label', { class: 'field' }, 'Shopify address', f.shopDomain), h('label', { class: 'field' }, 'Admin API access token', f.shopifyToken)),
    h('label', { class: 'field' }, 'Signature', f.signature), h('div', {}, h('button', { class: 'btn primary', type: 'submit' }, 'Add store'))));
}
