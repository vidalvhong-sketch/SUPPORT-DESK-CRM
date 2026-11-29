import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp, loginAs } from './helpers.js';
import { renderMacro } from '../src/macros.js';
import { ingestMessage } from '../src/mail/ingest.js';

test('fills first name and agent', () => {
  assert.equal(renderMacro('Hi {{first_name}}, {{agent}} here', { customerName: 'Maria Santos', agentName: 'Ana' }), 'Hi Maria, Ana here');
});
test('missing name falls back to there and Support Team', () => {
  assert.equal(renderMacro('Hi {{first_name}} - {{agent}}', {}), 'Hi there - Support Team');
});
test('{{ first_name }} with spaces works and unknown placeholders stay', () => {
  assert.equal(renderMacro('Hi {{ first_name }} {{order}}', { customerName: 'Liza' }), 'Hi Liza {{order}}');
});

test('store-specific macros listed with global ones; render for a ticket; agent cannot create', async () => {
  const { app, pool, close } = await buildApp();
  await pool.query("insert into stores (id, name, shop_domain) values (1,'Purenyx','p.myshopify.com'), (2,'Seora','s.myshopify.com')");
  const admin = await loginAs(app, 'admin', 'boss@example.com', 'Vhong');
  assert.equal((await admin.post('/api/macros').send({ name: 'All', body: 'Hi {{first_name}}', storeId: null })).status, 201);
  await admin.post('/api/macros').send({ name: 'Purenyx only', body: 'P', storeId: 1 });
  await admin.post('/api/macros').send({ name: 'Seora only', body: 'S', storeId: 2 });
  const list = await admin.get('/api/macros?storeId=1');
  assert.deepEqual(list.body.macros.map((m) => m.name).sort(), ['All', 'Purenyx only']);
  const t = await ingestMessage(pool, { clientId: 1, storeId: 1, direction: 'in', rfcMessageId: '<a@x>', providerMessageId: 'a', from: { email: 'm@x.com', name: 'Maria Santos' }, to: 'x', subject: 's', text: 't', date: new Date() });
  const all = list.body.macros.find((m) => m.name === 'All');
  const r = await admin.post(`/api/macros/${all.id}/render`).send({ ticketId: t.ticketId });
  assert.deepEqual(r.body, { text: 'Hi Maria' });
  const agent = await loginAs(app, 'agent');
  assert.equal((await agent.post('/api/macros').send({ name: 'x', body: 'y' })).status, 403);
  assert.equal((await agent.get('/api/macros?storeId=1')).status, 200);
  await close();
});
