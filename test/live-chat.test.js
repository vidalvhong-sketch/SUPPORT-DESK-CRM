import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { buildApp, loginAs } from './helpers.js';

async function setup({ enabled = true } = {}) {
  const ctx = await buildApp();
  await ctx.pool.query("insert into stores (id, name, chat_enabled, chat_key, chat_greeting) values (1,'Purenyx',$1,'pk_chat_1','Hi! How can we help?'), (2,'Seora',false,'pk_chat_2','')", [enabled]);
  const agent = await loginAs(ctx.app, 'agent', 'ana@example.com', 'Ana Cruz');
  return { ...ctx, agent, pub: request(ctx.app) };
}
const start = (pub, extra = {}) => pub.post('/chat/api/start').set('Origin', 'https://purenyx.com').send({ key: 'pk_chat_1', name: 'Maria', email: 'maria@example.com', message: 'Is the serum vegan?', page: 'https://purenyx.com/products/serum', ...extra });

test('the widget config tells the store name, greeting and whether someone is online', async () => {
  const { pub, agent, close } = await setup();
  let c = await pub.get('/chat/api/config?key=pk_chat_1').set('Origin', 'https://purenyx.com');
  assert.equal(c.status, 200);
  assert.equal(c.headers['access-control-allow-origin'], '*');
  assert.deepEqual({ ...c.body, color: undefined }, { store: 'Purenyx', greeting: 'Hi! How can we help?', online: false, color: undefined });
  await agent.put('/api/me/status').send({ status: 'online' });
  c = await pub.get('/chat/api/config?key=pk_chat_1');
  assert.equal(c.body.online, true);
  assert.equal((await pub.get('/chat/api/config?key=pk_chat_2')).status, 404, 'chat turned off');
  assert.equal((await pub.get('/chat/api/config?key=nope')).status, 404);
  await close();
});

test('starting a chat creates a Chat ticket for that store with the customer’s message', async () => {
  const { pub, agent, close } = await setup();
  const r = await start(pub);
  assert.equal(r.status, 201);
  assert.match(r.body.token, /^[A-Za-z0-9_-]{32,}$/);
  const list = (await agent.get('/api/tickets?view=all')).body.tickets;
  assert.equal(list.length, 1);
  assert.equal(list[0].channel, 'chat');
  assert.equal(list[0].storeName, 'Purenyx');
  assert.equal(list[0].customer.email, 'maria@example.com');
  const t = (await agent.get(`/api/tickets/${list[0].id}`)).body;
  assert.equal(t.messages[0].body, 'Is the serum vegan?');
  assert.equal(t.messages[0].direction, 'in');
  assert.equal(t.messages[0].channel, 'chat');
  assert.equal(t.ticket.chatLive, true);
  await close();
});

test('the agent’s chat reply reaches the bubble; notes and emails do not; the customer’s follow-up reopens the ticket', async () => {
  const { pub, agent, pool, close } = await setup();
  const { token } = (await start(pub)).body;
  const id = (await agent.get('/api/tickets?view=all')).body.tickets[0].id;
  await agent.post(`/api/tickets/${id}/notes`).send({ body: 'internal: check stock' });
  await agent.post(`/api/tickets/${id}/log`).send({ text: 'Yes, it is 100% vegan!', direction: 'out', channel: 'chat' });
  await agent.patch(`/api/tickets/${id}`).send({ status: 'pending' });
  const m = await pub.get(`/chat/api/messages?token=${token}`);
  assert.equal(m.status, 200);
  assert.deepEqual(m.body.messages.map((x) => [x.from, x.text]), [['you', 'Is the serum vegan?'], ['agent', 'Yes, it is 100% vegan!']]);
  assert.equal(m.body.messages[1].name, 'Ana');
  const since = m.body.messages[1].id;
  assert.equal((await pub.get(`/chat/api/messages?token=${token}&after=${since}`)).body.messages.length, 0);
  assert.equal((await pub.post('/chat/api/messages').send({ token, text: 'Great, thanks!' })).status, 201);
  const t = (await pool.query('select status from tickets where id=$1', [id])).rows[0];
  assert.equal(t.status, 'open');
  await close();
});

test('nobody online: email is required so the team can answer by email', async () => {
  const { pub, close } = await setup();
  const r = await start(pub, { email: '' });
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { error: 'invalid', field: 'email' });
  await close();
});

test('bad or missing input is refused; bots filling the hidden field are dropped', async () => {
  const { pub, agent, close } = await setup();
  assert.equal((await start(pub, { message: '  ' })).status, 400);
  assert.equal((await start(pub, { key: 'pk_chat_2' })).status, 404);
  assert.equal((await start(pub, { message: 'x'.repeat(2001) })).status, 400);
  assert.equal((await pub.get('/chat/api/messages?token=wrong')).status, 404);
  const bot = await start(pub, { website: 'http://spam' });
  assert.equal(bot.status, 201, 'looks fine to the bot');
  assert.equal((await agent.get('/api/tickets?view=all')).body.tickets.length, 0, 'but no ticket');
  await close();
});

test('a visitor cannot flood the desk', async () => {
  const { pub, close } = await setup();
  const { token } = (await start(pub)).body;
  let last;
  for (let i = 0; i < 21; i++) last = await pub.post('/chat/api/messages').send({ token, text: 'hi ' + i });
  assert.equal(last.status, 429);
  await close();
});

test('admins turn chat on per store, set the greeting and get the snippet; the key can be changed', async () => {
  const ctx = await buildApp({ env: { PUBLIC_URL: 'http://desk.example.com' } });
  await ctx.pool.query("insert into stores (id, name) values (1,'Purenyx')");
  const admin = await loginAs(ctx.app, 'admin');
  const on = await admin.put('/api/stores/1/chat').send({ enabled: true, greeting: 'Hello from Purenyx!' });
  assert.equal(on.status, 200);
  assert.equal(on.body.enabled, true);
  assert.match(on.body.snippet, /^<script src="http:\/\/desk\.example\.com\/chat\/widget\.js" data-key="[A-Za-z0-9_-]{16,}" async><\/script>$/);
  const key1 = on.body.key;
  const again = await admin.post('/api/stores/1/chat/new-key');
  assert.notEqual(again.body.key, key1);
  assert.equal((await request(ctx.app).get(`/chat/api/config?key=${key1}`)).status, 404, 'old key stops working');
  const agent = await loginAs(ctx.app, 'agent');
  assert.equal((await agent.put('/api/stores/1/chat').send({ enabled: false })).status, 403);
  await ctx.close();
});

test('the widget script can be loaded from another website', async () => {
  const { pub, close } = await setup();
  const r = await pub.get('/chat/widget.js');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /javascript/);
  assert.equal(r.headers['cross-origin-resource-policy'], 'cross-origin');
  await close();
});
