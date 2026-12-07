import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp, loginAs } from './helpers.js';
import { ingestMessage } from '../src/mail/ingest.js';

async function setup(n = 3) {
  const ctx = await buildApp();
  await ctx.pool.query("insert into stores (id, name) values (1,'Purenyx')");
  const ids = [];
  for (let i = 0; i < n; i++) {
    const r = await ingestMessage(ctx.pool, { clientId: 1, storeId: 1, direction: 'in', providerThreadId: 't' + i, providerMessageId: 'm' + i, rfcMessageId: `<${i}@x>`,
      from: { email: `c${i}@example.com`, name: 'C' + i }, to: 'support@purenyx.co', subject: 'Question ' + i, text: 'hi', date: new Date(Date.UTC(2026, 11, 1, i)) });
    ids.push(r.ticketId);
  }
  return { ...ctx, ids, agent: await loginAs(ctx.app, 'agent') };
}

test('every ticket gets its own number, counting up from 1001', async () => {
  const { agent, ids, close } = await setup();
  const nums = [];
  for (const id of ids) nums.push((await agent.get(`/api/tickets/${id}`)).body.ticket.number);
  assert.deepEqual(nums, [1001, 1002, 1003]);
  const list = (await agent.get('/api/tickets?view=all')).body.tickets;
  assert.deepEqual(list.map((t) => t.number).sort(), [1001, 1002, 1003]);
  await close();
});

test('a phone or chat ticket also gets the next number', async () => {
  const { agent, close } = await setup(1);
  const r = await agent.post('/api/tickets').send({ channel: 'call', storeId: 1, direction: 'in', contact: '+15551234', name: 'Bo', subject: 'Call', text: 'Called about order' });
  assert.equal(r.status, 201);
  const t = (await agent.get(`/api/tickets/${r.body.id}`)).body.ticket;
  assert.equal(t.number, 1002);
  await close();
});

test('search finds a ticket by its number, with or without #', async () => {
  const { agent, close } = await setup();
  for (const q of ['1002', '#1002']) {
    const r = await agent.get('/api/tickets?view=all&q=' + encodeURIComponent(q));
    assert.deepEqual(r.body.tickets.map((t) => t.number), [1002], q);
  }
  await close();
});

test('the spreadsheet download includes the ticket number', async () => {
  const { agent, close } = await setup(1);
  const csv = (await agent.get('/api/tickets/export.csv?view=all')).text;
  assert.match(csv.split('\n')[0], /Ticket #/);
  assert.match(csv, /\n"1001",/);
  await close();
});
