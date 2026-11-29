import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp, loginAs } from './helpers.js';
import { ingestMessage } from '../src/mail/ingest.js';

let n = 0;
const msg = (over) => ({ clientId: 1, storeId: 1, direction: 'in', providerThreadId: 'th' + (++n), providerMessageId: 'p' + n, rfcMessageId: `<m${n}@x>`,
  from: { email: `c${n}@example.com`, name: 'Cust ' + n }, to: 'support@x.co', subject: 'Subject ' + n, text: 'body ' + n, date: new Date(Date.UTC(2026, 11, 1, n)), ...over });

async function setup() {
  const ctx = await buildApp();
  const { pool } = ctx;
  await pool.query("insert into stores (id, name, shop_domain) values (1,'Purenyx','p.myshopify.com'), (2,'Seora','s.myshopify.com')");
  const agent = await loginAs(ctx.app, 'agent', 'ana@example.com', 'Ana');
  const a = await ingestMessage(pool, msg({ subject: 'Mine open', text: 'The parcel is DAMAGED badly' }));
  const b = await ingestMessage(pool, msg({ subject: 'Unassigned open', storeId: 2 }));
  const c = await ingestMessage(pool, msg({ subject: 'Closed one', from: { email: 'q@example.com', name: 'Quote, "Q"' } }));
  await pool.query('update tickets set assignee_id=$1 where id=$2', [agent.userId, a.ticketId]);
  await pool.query("update tickets set status='closed' where id=$1", [c.ticketId]);
  return { ...ctx, agent, ids: { a: a.ticketId, b: b.ticketId, c: c.ticketId } };
}

test('views filter correctly', async () => {
  const { agent, close } = await setup();
  const counts = await agent.get('/api/tickets/counts');
  assert.deepEqual(counts.body, { open: 2, mine: 1, unassigned: 1, pending: 0, closed: 1, all: 3 });
  const mine = await agent.get('/api/tickets?view=mine');
  assert.deepEqual(mine.body.tickets.map((t) => t.subject), ['Mine open']);
  assert.equal(mine.body.total, 1);
  assert.equal(mine.body.tickets[0].assignee.name, 'Ana');
  assert.equal(mine.body.tickets[0].storeName, 'Purenyx');
  await close();
});

test('search finds text inside message body, case-insensitive', async () => {
  const { agent, close } = await setup();
  const res = await agent.get('/api/tickets?view=all&q=damaged');
  assert.deepEqual(res.body.tickets.map((t) => t.subject), ['Mine open']);
  const pct = await agent.get('/api/tickets?view=all&q=%25');
  assert.equal(pct.body.total, 0);
  await close();
});

test('store filter', async () => {
  const { agent, close } = await setup();
  const res = await agent.get('/api/tickets?view=all&storeId=2');
  assert.deepEqual(res.body.tickets.map((t) => t.subject), ['Unassigned open']);
  await close();
});

test('detail returns messages and notes; tags normalized; note added with author', async () => {
  const { agent, ids, close } = await setup();
  const p = await agent.patch(`/api/tickets/${ids.a}`).send({ tags: [' #Refund', 'refund', 'VIP '], priority: 'urgent', status: 'pending' });
  assert.equal(p.status, 200);
  await agent.post(`/api/tickets/${ids.a}/notes`).send({ body: 'Called courier' });
  const d = await agent.get(`/api/tickets/${ids.a}`);
  assert.deepEqual(d.body.ticket.tags, ['Refund', 'VIP']);
  assert.equal(d.body.ticket.priority, 'urgent');
  assert.equal(d.body.ticket.status, 'pending');
  assert.equal(d.body.messages[0].body, 'The parcel is DAMAGED badly');
  assert.equal(d.body.notes[0].body, 'Called courier');
  assert.equal(d.body.notes[0].author.name, 'Ana');
  await close();
});

test('invalid status and unknown assignee rejected', async () => {
  const { agent, ids, close } = await setup();
  assert.equal((await agent.patch(`/api/tickets/${ids.a}`).send({ status: 'done' })).status, 400);
  assert.equal((await agent.patch(`/api/tickets/${ids.a}`).send({ assigneeId: 9999 })).status, 400);
  await close();
});

test('manual sms ticket created with first message', async () => {
  const { agent, close } = await setup();
  const res = await agent.post('/api/tickets').send({ channel: 'sms', storeId: 1, customerName: 'Liza', contact: '+63 918 555 0199', subject: 'Address change', text: 'Can I change my address?', direction: 'in' });
  assert.equal(res.status, 201);
  const d = await agent.get(`/api/tickets/${res.body.id}`);
  assert.equal(d.body.ticket.channel, 'sms');
  assert.equal(d.body.ticket.customer.name, 'Liza');
  assert.equal(d.body.messages[0].body, 'Can I change my address?');
  await close();
});

test('csv quotes commas and quotes', async () => {
  const { agent, close } = await setup();
  const res = await agent.get('/api/tickets/export.csv?view=all');
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /text\/csv/);
  const lines = res.text.trim().split('\n');
  assert.equal(lines[0], '"Ticket","Store","Channel","Status","Priority","Assignee","Tags","Customer","Email","Subject","Last activity"');
  assert.ok(lines.some((l) => l.includes('"Quote, ""Q"""')));
  assert.equal(lines.length, 4);
  await close();
});

test('tickets from another client_id never returned', async () => {
  const { agent, pool, close } = await setup();
  await pool.query("insert into clients (id, name) values (2,'Other')");
  const { rows } = await pool.query("insert into tickets (client_id, subject) values (2,'Secret') returning id");
  const list = await agent.get('/api/tickets?view=all');
  assert.ok(!list.body.tickets.some((t) => t.subject === 'Secret'));
  assert.equal((await agent.get(`/api/tickets/${rows[0].id}`)).status, 404);
  await close();
});
