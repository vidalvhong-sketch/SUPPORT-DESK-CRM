import { api } from '../api.js';
import { h, mount, when } from '../dom.js';
import { S, toast, errText, isEcom, T } from '../state.js';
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
    h('section', {}, h('h2', {}, T().many), h('p', { class: 'muted' }, isEcom() ? 'Each store has its own support email (forwarded in) and can optionally connect its Shopify admin (read-only).' : 'Each inbox is a team or brand email (Support, Sales, Billing…) forwarded into the desk. Tickets from every inbox land in one queue.'),
      S.stores.length ? S.stores.map((s) => storeCard(s, inboxFor(s.id))) : h('p', { class: 'muted' }, `No ${T().many.toLowerCase()} yet.`)),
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
  const shopBox = h('div', {});
  return h('div', { class: 'card' },
    h('div', { class: 'row' }, h('h3', {}, s.name), h('span', { class: 'muted' }, isEcom() ? (s.shopDomain || '') : ''), h('span', { class: 'spacer' }), isEcom() && s.hasShopify ? test : null,
      h('button', { class: 'btn', type: 'button', onclick: async (e) => {
        const b = e.currentTarget;
        if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Click again to remove'; setTimeout(() => { b.dataset.armed = ''; b.textContent = 'Remove'; }, 4000); return; }
        try { await api('DELETE', `/api/stores/${s.id}`); await reloadBasics(); renderIntegrations(); } catch (x) { toast(`This ${T().lower} has tickets, so it cannot be removed.`); }
      } }, 'Remove')),
    result,
    !isEcom() ? null : h('div', { class: 'row' }, h('b', {}, 'Shopify: '), s.hasShopify ? h('span', {}, 'connected') : h('span', { class: 'muted' }, 'not connected'),
      h('button', { class: 'btn', type: 'button', onclick: () => mount(shopBox, shopifyForm(s)) }, s.hasShopify ? 'Change Shopify keys' : 'Connect Shopify')),
    shopBox,
    forwardingBlock(s, inbox),
    phoneBlock(s),
    chatBlock(s),
    h('details', {}, h('summary', { class: 'muted' }, 'Other ways to connect an inbox (instead of forwarding)'),
      h('div', {}, h('b', {}, 'Mailbox: '), inbox && inbox.provider !== 'forward' ? `${inbox.address} (${inbox.provider === 'google' ? 'Google' : 'IMAP/SMTP'})` : 'not connected',
        inbox?.lastError ? h('p', { class: 'error' }, `Last sync error: ${inbox.lastError}`) : inbox?.lastSyncAt ? h('span', { class: 'muted' }, ` · synced ${when(inbox.lastSyncAt)}`) : null),
      h('div', { class: 'row' },
        h('a', { class: 'btn', href: `/auth/google-mail/start?storeId=${s.id}` }, inbox?.provider === 'google' ? 'Reconnect Google' : 'Connect Google mail'),
        h('button', { class: 'btn', type: 'button', onclick: () => mount(imapBox, imapForm(s)) }, 'Gmail app password / Zoho / other (IMAP)')),
      imapBox));
}

function forwardingBlock(s, inbox) {
  const replyBox = h('div', {});
  const copy = h('button', { class: 'btn', type: 'button', onclick: async () => {
    try { await navigator.clipboard.writeText(s.forwardAddress); toast('Forwarding address copied.'); } catch { toast(s.forwardAddress); }
  } }, 'Copy');
  const replies = inbox?.provider === 'forward' ? `replies go out from ${inbox.address}` : 'not set up yet: replies are saved in the desk only';
  return h('div', { class: 'card' },
    h('div', { class: 'row' }, h('b', {}, 'Forward support emails to: '),
      s.forwardAddress ? [h('code', {}, s.forwardAddress), copy] : h('span', { class: 'muted' }, 'set INBOUND_DOMAIN in Railway to get this store’s address')),
    h('p', { class: 'muted' }, `Set the ${T().lower}’s mailbox (Gmail, Zoho, Outlook…) to auto-forward every email to this address. New emails appear as tickets within seconds. Gmail sends a confirmation code first: it will arrive here as a ticket.`),
    h('div', { class: 'row' }, h('b', {}, 'Reply settings: '), h('span', { class: inbox?.provider === 'forward' ? '' : 'muted' }, replies),
      h('button', { class: 'btn', type: 'button', onclick: () => mount(replyBox, replyForm(s, inbox)) }, inbox?.provider === 'forward' ? 'Change' : 'Set up replies')),
    replyBox);
}

// The store's Telnyx number: texts and (soon) calls to it become this store's tickets; texts are sent from it.
function phoneBlock(s) {
  const input = h('input', { class: 'input', value: s.phoneNumber || '', placeholder: '+1 312 555 0100', inputmode: 'tel', 'aria-label': 'Phone and text number' });
  return h('div', { class: 'card phone-setup' },
    h('div', { class: 'row' }, h('b', {}, 'Phone & text number: '), s.phoneNumber ? h('code', {}, s.phoneNumber) : h('span', { class: 'muted' }, 'not set')),
    h('p', { class: 'muted' }, 'The Telnyx number for this store. Texts to it arrive as SMS tickets, and agents’ text replies are sent from it. Leave empty if the store has no number yet.'),
    h('div', { class: 'row' }, input, h('button', { class: 'btn', type: 'button', onclick: async () => {
      try { const r = await api('PUT', `/api/stores/${s.id}/phone`, { phoneNumber: input.value }); toast(r.phoneNumber ? `Saved: ${r.phoneNumber}` : 'Number removed.'); await reloadBasics(); renderIntegrations(); }
      catch (x) { toast(x.data?.error === 'exists' ? 'Another store already uses that number.' : x.data?.field === 'phoneNumber' ? 'Use a full number like +1 312 555 0100.' : errText(x)); }
    } }, 'Save number')));
}

// Live chat bubble for this store's website: switch, greeting, the one-line code to paste, and a new key if the old one leaked.
function chatBlock(s) {
  const box = h('div', { class: 'card chat-setup' }, h('b', {}, 'Live chat bubble'), h('span', { class: 'muted' }, ' Loading…'));
  (async () => {
    let c;
    try { c = await api('GET', `/api/stores/${s.id}/chat`); } catch { mount(box, h('p', { class: 'error' }, 'Could not load the chat settings.')); return; }
    const on = h('input', { type: 'checkbox', checked: c.enabled });
    const greeting = h('input', { class: 'input', maxlength: '300', value: c.greeting || '', placeholder: 'Hi! How can we help today?', 'aria-label': 'Greeting' });
    const copy = (text, msg) => async () => { try { await navigator.clipboard.writeText(text); toast(msg); } catch { toast(text); } };
    mount(box, h('div', { class: 'row' }, h('b', {}, 'Live chat bubble'), h('span', { class: c.enabled ? 'badge ok' : 'badge' }, c.enabled ? 'on' : 'off')),
      h('label', { class: 'row' }, on, 'Show the chat bubble on this store’s website'),
      field('Greeting', greeting),
      h('button', { class: 'btn primary', type: 'button', onclick: async () => {
        try { await api('PUT', `/api/stores/${s.id}/chat`, { enabled: on.checked, greeting: greeting.value }); toast(on.checked ? 'Chat is on. Paste the code below into the store’s theme if you haven’t yet.' : 'Chat is off: the bubble disappears from the website.'); chatBlockRefresh(); } catch (x) { toast(errText(x)); }
      } }, 'Save chat settings'),
      c.snippet ? [
        h('p', { class: 'muted' }, 'Paste this one line into the store’s theme, just before </body>. Shopify: Online Store → Themes → ⋯ → Edit code → layout/theme.liquid.'),
        h('div', { class: 'row' }, h('code', { class: 'snippet' }, c.snippet), h('button', { class: 'btn', type: 'button', onclick: copy(c.snippet, 'Chat code copied.') }, 'Copy code')),
        h('button', { class: 'btn ghost small', type: 'button', onclick: async (e) => {
          const b = e.currentTarget;
          if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Click again: the old code stops working'; return; }
          try { await api('POST', `/api/stores/${s.id}/chat/new-key`); toast('New code made. Paste it into the theme again.'); chatBlockRefresh(); } catch (x) { toast(errText(x)); }
        } }, 'Make a new code')] : h('p', { class: 'muted' }, 'Tick the box and save to get the code for the website.'));
    function chatBlockRefresh() { const fresh = chatBlock(s); box.replaceWith(fresh); }
  })();
  return box;
}

function replyForm(s, inbox) {
  const cur = inbox?.provider === 'forward' ? inbox : {};
  const f = {
    address: h('input', { class: 'input', type: 'email', required: true, placeholder: 'support@yourstore.com', value: cur.address || '' }),
    username: h('input', { class: 'input', required: true, value: cur.username || '' }),
    password: h('input', { class: 'input', type: 'password', required: true, autocomplete: 'new-password' }),
    smtpHost: h('input', { class: 'input', required: true, placeholder: 'smtp.gmail.com or smtp.zoho.com', value: cur.smtpHost || '' }),
    smtpPort: h('input', { class: 'input', value: String(cur.smtpPort || 465), inputmode: 'numeric' }),
  };
  return h('form', { class: 'card', onsubmit: async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/inboxes/forward', { storeId: s.id, ...Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value])) }); toast('Reply settings saved.'); renderIntegrations(); }
    catch (x) { toast(x.data?.error === 'login_failed' ? 'Could not log in to that mail server. Check the username, app password and server.' : errText(x)); }
  } }, h('p', { class: 'muted' }, `The ${T().lower}’s own mailbox sends the replies, so customers see its own address. For Gmail use smtp.gmail.com, port 465 and a Google app password.`),
  h('div', { class: 'grid2' }, field('Reply-from address', f.address), field('Username', f.username), field('App password', f.password),
    field('SMTP server', f.smtpHost), field('SMTP port', f.smtpPort)),
  h('button', { class: 'btn primary', type: 'submit' }, 'Test and save'));
}

function imapForm(s) {
  const f = {
    address: h('input', { class: 'input', type: 'email', required: true }), username: h('input', { class: 'input', required: true }),
    password: h('input', { class: 'input', type: 'password', required: true, autocomplete: 'new-password' }),
    imapHost: h('input', { class: 'input', required: true, placeholder: 'imap.gmail.com or imap.zoho.com' }), imapPort: h('input', { class: 'input', value: '993', inputmode: 'numeric' }),
    smtpHost: h('input', { class: 'input', required: true, placeholder: 'smtp.gmail.com or smtp.zoho.com' }), smtpPort: h('input', { class: 'input', value: '465', inputmode: 'numeric' }),
  };
  return h('form', { class: 'card', onsubmit: async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/inboxes/imap', { storeId: s.id, ...Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value])) }); toast('Inbox connected.'); renderIntegrations(); }
    catch (x) { toast(errText(x)); }
  } }, h('div', { class: 'grid2' }, field('Inbox address', f.address), field('Username', f.username), field('App password', f.password),
    field('IMAP server', f.imapHost), field('IMAP port', f.imapPort), field('SMTP server', f.smtpHost), field('SMTP port', f.smtpPort)),
  h('button', { class: 'btn primary', type: 'submit' }, 'Test and connect'));
}

const shopifyHelp = () => h('p', { class: 'muted' }, 'From the store owner’s Shopify Dev Dashboard app (Settings → Apps → Develop apps → Build apps using Dev Dashboard). Scopes: read_customers, read_orders, read_fulfillments, read_shopify_payments_disputes.');
const shopifyFields = (s = {}) => ({
  shopDomain: h('input', { class: 'input', placeholder: 'yourstore.myshopify.com', value: s.shopDomain || '' }),
  shopifyClientId: h('input', { class: 'input', autocomplete: 'off', value: s.shopifyClientId || '' }),
  shopifyClientSecret: h('input', { class: 'input', type: 'password', autocomplete: 'new-password', placeholder: s.hasShopify ? 'Leave blank to keep the current secret' : '' }),
});
const shopifyInputs = (f) => [h('label', { class: 'field' }, 'Shopify address', f.shopDomain), h('label', { class: 'field' }, 'Shopify Client ID', f.shopifyClientId),
  h('label', { class: 'field' }, 'Shopify Client secret', f.shopifyClientSecret)];
const values = (f) => Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value]).filter(([, v]) => v.trim() !== ''));
const storeErr = (x) => ({ shopDomain: 'Add the store’s .myshopify.com address.', shopifyClientId: 'Add the Shopify Client ID.', shopifyClientSecret: 'Add the Shopify Client secret.' })[x.data?.field] || errText(x);

function shopifyForm(s) {
  const f = shopifyFields(s);
  return h('form', { class: 'card', onsubmit: async (e) => {
    e.preventDefault();
    try { await api('PATCH', `/api/stores/${s.id}`, values(f)); await reloadBasics(); toast('Shopify saved. Click Test Shopify to check it.'); renderIntegrations(); }
    catch (x) { toast(storeErr(x)); }
  } }, shopifyHelp(), h('div', { class: 'grid2' }, ...shopifyInputs(f)), h('button', { class: 'btn primary', type: 'submit' }, 'Save Shopify'));
}

function addStore() {
  const ecom = isEcom();
  const f = { name: h('input', { class: 'input', required: true, placeholder: ecom ? '' : 'e.g. Support, Sales, Billing' }), ...(ecom ? shopifyFields() : {}), signature: h('textarea', { class: 'input', placeholder: 'Email signature for replies' }) };
  return h('form', { onsubmit: async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/stores', values(f)); await reloadBasics(); toast(`${T().one} added. Copy its forwarding address below.`); renderIntegrations(); }
    catch (x) { toast(storeErr(x)); }
  } }, h('section', {}, h('h2', {}, `Add ${ecom ? 'a store' : 'an inbox'}`),
    ecom ? h('p', { class: 'muted' }, 'Only the name is required. You can connect Shopify now or later.') : null,
    h('div', { class: 'grid2' }, h('label', { class: 'field' }, `${T().one} name`, f.name), ...(ecom ? shopifyInputs(f) : [])),
    ecom ? shopifyHelp() : null,
    h('label', { class: 'field' }, 'Signature', f.signature), h('div', {}, h('button', { class: 'btn primary', type: 'submit' }, `Add ${T().lower}`))));
}
