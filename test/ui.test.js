import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseHTML } from 'linkedom';
import { buildApp, loginAs } from './helpers.js';
import request from 'supertest';

const { window } = parseHTML('<!doctype html><html><head><title>x</title></head><body><header><span class="company-name"></span><img class="company-logo" hidden></header></body></html>');
globalThis.document = window.document;
const { h } = await import('../public/js/dom.js');
const { applyPrefs, applyBranding } = await import('../public/js/prefs.js');

test('h() renders hostile text as text', () => {
  const el = h('div', { class: 'x' }, '<img src=x onerror=alert(1)>', null, ['a', h('b', {}, 'c')]);
  assert.equal(el.querySelector('img'), null);
  assert.equal(el.textContent, '<img src=x onerror=alert(1)>ac');
  assert.equal(el.className, 'x');
});

test('h() wires event handlers and boolean attributes', () => {
  let clicked = 0;
  const b = h('button', { onclick: () => clicked++, disabled: false, type: 'button' }, 'Go');
  b.dispatchEvent(new window.Event('click'));
  assert.equal(clicked, 1);
  assert.equal(b.hasAttribute('disabled'), false);
});

test('applyPrefs sets data attributes', () => {
  applyPrefs({ theme: 'coffee', textSize: 'large' });
  assert.equal(document.documentElement.getAttribute('data-theme'), 'coffee');
  assert.equal(document.documentElement.getAttribute('data-text'), 'large');
  applyPrefs({ theme: 'neon', textSize: 'huge' });
  assert.equal(document.documentElement.getAttribute('data-theme'), 'light');
  assert.equal(document.documentElement.getAttribute('data-text'), 'normal');
});

test('applyBranding sets name, accent, logo and title', () => {
  applyBranding({ companyName: 'Purenyx Support', accent: '#1D4ED8', hasLogo: true, hasBackground: true });
  assert.equal(document.querySelector('.company-name').textContent, 'Purenyx Support');
  assert.equal(document.title, 'Purenyx Support');
  assert.equal(document.documentElement.style.getPropertyValue('--accent'), '#1D4ED8');
  assert.equal(document.querySelector('.company-logo').getAttribute('src'), '/api/branding/logo');
  assert.equal(document.documentElement.classList.contains('has-bg'), true);
});

test('html pages have no inline script or style', () => {
  for (const f of ['public/index.html', 'public/login.html']) {
    const html = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, f + ' inline script');
    assert.doesNotMatch(html, /<style/i, f + ' style tag');
    assert.doesNotMatch(html, /\sstyle=/i, f + ' style attribute');
    assert.doesNotMatch(html, /\son[a-z]+=/i, f + ' inline handler');
  }
});

test('public config exposes google client id, send mode and read-only flag only', async () => {
  const { app, close } = await buildApp({ env: { GOOGLE_CLIENT_ID: 'cid.apps.googleusercontent.com', SEND_MODE: 'draft', SERVICE_READ_ONLY: 'true', ANTHROPIC_API_KEY: 'secret' } });
  const res = await request(app).get('/auth/config');
  assert.deepEqual(res.body, { googleClientId: 'cid.apps.googleusercontent.com', sendMode: 'draft', readOnly: true });
  await close();
});

test('agents list shows assignable people to any signed-in role', async () => {
  const { app, close } = await buildApp();
  await loginAs(app, 'admin', 'boss@example.com', 'Vhong');
  await loginAs(app, 'observer', 'cb@example.com', 'Chargeblast');
  const agent = await loginAs(app, 'agent', 'ana@example.com', 'Ana');
  const res = await agent.get('/api/agents');
  assert.deepEqual(res.body.agents.map((a) => a.name).sort(), ['Ana', 'Vhong']);
  await close();
});

test('log a follow-up message on a hand-logged ticket', async () => {
  const { app, pool, close } = await buildApp();
  await pool.query("insert into stores (id, name, shop_domain) values (1,'Purenyx','p.myshopify.com')");
  const agent = await loginAs(app, 'agent', 'ana@example.com', 'Ana');
  const t = await agent.post('/api/tickets').send({ channel: 'chat', storeId: 1, customerName: 'Jo', contact: 'jo@example.com', subject: 'Size', text: 'Hi', direction: 'in' });
  const r = await agent.post(`/api/tickets/${t.body.id}/log`).send({ text: 'Sent size chart', direction: 'out' });
  assert.equal(r.status, 201);
  const d = await agent.get(`/api/tickets/${t.body.id}`);
  assert.deepEqual(d.body.messages.map((m) => [m.direction, m.body]), [['in', 'Hi'], ['out', 'Sent size chart']]);
  assert.equal((await agent.post(`/api/tickets/${t.body.id}/log`).send({ text: '' })).status, 400);
  await close();
});

test('linkify makes https links clickable and keeps everything else as text', async () => {
  const { linkify } = await import('../public/js/dom.js');
  const el = h('div', {}, linkify('Confirm: https://mail-settings.google.com/mail/vf-abc?x=1&y=2. Or javascript:alert(1) <b>hi</b> http://plain.example'));
  const links = el.querySelectorAll('a');
  assert.equal(links.length, 1);
  assert.equal(links[0].getAttribute('href'), 'https://mail-settings.google.com/mail/vf-abc?x=1&y=2');
  assert.equal(links[0].getAttribute('target'), '_blank');
  assert.equal(links[0].getAttribute('rel'), 'noopener noreferrer');
  assert.equal(el.textContent, 'Confirm: https://mail-settings.google.com/mail/vf-abc?x=1&y=2. Or javascript:alert(1) <b>hi</b> http://plain.example');
  assert.equal(el.querySelector('b'), null);
});

test('splitQuoted keeps only the new part of a reply and hides the quoted history', async () => {
  const { splitQuoted } = await import('../public/js/dom.js');
  const gmail = 'test yes nmn\n\nOn Mon, Dec 7, 2026 at 11:58 AM Vhong Vidal <vidalvhong@gmail.com>\nwrote:\n\n> test 3\n>\n> On Mon, Dec 7, 2026 at 11:50 AM Vhong Vidal <vidalvhong@gmail.com> wrote:\n>> another test 2';
  const g = splitQuoted(gmail);
  assert.equal(g.main, 'test yes nmn');
  assert.match(g.quoted, /^On Mon, Dec 7/);
  assert.match(g.quoted, /another test 2/);
  const outlook = 'Thanks, that works.\r\n\r\n________________________________\r\nFrom: Purenyx Support <support@purenyx.co>\r\nSent: Monday, December 7, 2026 9:00 AM\r\nTo: Maria\r\nSubject: Re: order\r\n\r\nHi Maria';
  assert.equal(splitQuoted(outlook).main, 'Thanks, that works.');
  const plainQuote = 'Yes please\n\n> Do you want a refund?\n> Thanks';
  assert.deepEqual(splitQuoted(plainQuote), { main: 'Yes please', quoted: '> Do you want a refund?\n> Thanks' });
  const fwd = 'See below\n\n---------- Forwarded message ---------\nFrom: someone';
  assert.equal(splitQuoted(fwd).main, 'See below');
  const none = 'Hi, my order #4821 has not arrived.\nCan you check?';
  assert.deepEqual(splitQuoted(none), { main: none, quoted: '' });
  const onlyQuote = '> just a quote';
  assert.deepEqual(splitQuoted(onlyQuote), { main: onlyQuote, quoted: '' }, 'never hide everything');
});
