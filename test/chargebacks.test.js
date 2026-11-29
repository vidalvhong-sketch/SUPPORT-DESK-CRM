import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp, loginAs } from './helpers.js';

async function setup() {
  const ctx = await buildApp();
  const admin = await loginAs(ctx.app, 'admin', 'boss@example.com', 'Boss');
  const agent = await loginAs(ctx.app, 'agent', 'ana@example.com', 'Ana');
  const cb = await loginAs(ctx.app, 'chargeback', 'cb@example.com', 'Carla CB');
  const viewer = await loginAs(ctx.app, 'observer', 'tyler@example.com', 'Tyler');
  await ctx.pool.query("insert into stores (id, name) values (1, 'Purenyx'), (2, 'Seora')");
  await ctx.pool.query("insert into customers (id, email, name) values (1, 'maria@example.com', 'Maria')");
  const ticket = async (store, subject) => (await ctx.pool.query("insert into tickets (store_id, customer_id, subject) values ($1, 1, $2) returning id", [store, subject])).rows[0].id;
  const t1 = await ticket(1, 'Chargeback on #4821');
  const t2 = await ticket(2, 'Dispute: not received');
  await ctx.pool.query("insert into messages (ticket_id, direction, body_text) values ($1, 'in', 'My bank says…')", [t1]);
  return { ...ctx, admin, agent, cb, viewer, t1, t2 };
}
const CASE = { status: 'pending_docs', amount: '60.25', currency: 'USD', reason: 'not_received', dueDate: '2026-12-05', orderName: '#4821' };

test('the chargeback team can read tickets but cannot reply, note, change tickets or settings', async () => {
  const { cb, t1, close } = await setup();
  assert.equal((await cb.get('/api/tickets?view=all')).status, 200);
  assert.equal((await cb.get(`/api/tickets/${t1}`)).status, 200);
  assert.equal((await cb.post(`/api/tickets/${t1}/reply`).send({ body: 'hi' })).status, 403);
  assert.equal((await cb.post(`/api/tickets/${t1}/notes`).send({ body: 'hi' })).status, 403);
  assert.equal((await cb.patch(`/api/tickets/${t1}`).send({ status: 'closed' })).status, 403);
  assert.equal((await cb.get('/api/users')).status, 403);
  assert.equal((await cb.post('/api/stores').send({ name: 'X' })).status, 403);
  await close();
});

test('the chargeback team records a case: status, amount, reason, deadline, order', async () => {
  const { cb, agent, t1, close } = await setup();
  const put = await cb.put(`/api/tickets/${t1}/dispute`).send(CASE);
  assert.equal(put.status, 200);
  const got = (await agent.get(`/api/tickets/${t1}/dispute`)).body;
  assert.deepEqual(
    { status: got.dispute.status, amount: got.dispute.amount, currency: got.dispute.currency, reason: got.dispute.reason, dueDate: got.dispute.dueDate, orderName: got.dispute.orderName, updatedBy: got.dispute.updatedBy },
    { status: 'pending_docs', amount: '60.25', currency: 'USD', reason: 'not_received', dueDate: '2026-12-05', orderName: '#4821', updatedBy: 'Carla CB' });
  assert.deepEqual(got.events.map((e) => [e.from, e.to, e.by]), [[null, 'pending_docs', 'Carla CB']]);
  await close();
});

test('a ticket without a case says so', async () => {
  const { agent, t2, close } = await setup();
  const r = await agent.get(`/api/tickets/${t2}/dispute`);
  assert.equal(r.status, 200);
  assert.equal(r.body.dispute, null);
  assert.deepEqual(r.body.notes, []);
  await close();
});

test('status changes are logged and a final result is time-stamped', async () => {
  const { cb, admin, pool, t1, close } = await setup();
  await cb.put(`/api/tickets/${t1}/dispute`).send(CASE);
  await cb.put(`/api/tickets/${t1}/dispute`).send({ status: 'docs_submitted' });
  await admin.put(`/api/tickets/${t1}/dispute`).send({ status: 'won' });
  const got = (await cb.get(`/api/tickets/${t1}/dispute`)).body;
  assert.deepEqual(got.events.map((e) => [e.from, e.to]), [[null, 'pending_docs'], ['pending_docs', 'docs_submitted'], ['docs_submitted', 'won']]);
  assert.equal(got.dispute.amount, '60.25', 'fields not sent stay as they were');
  assert.ok((await pool.query('select outcome_at from dispute_cases where ticket_id=$1', [t1])).rows[0].outcome_at);
  await cb.put(`/api/tickets/${t1}/dispute`).send({ status: 'under_review' });
  assert.equal((await pool.query('select outcome_at from dispute_cases where ticket_id=$1', [t1])).rows[0].outcome_at, null, 'reopened case clears the result time');
  await close();
});

test('bad values are refused', async () => {
  const { cb, t1, close } = await setup();
  for (const [k, v] of [['status', 'maybe'], ['reason', 'bored'], ['amount', '-5'], ['amount', 'abc'], ['dueDate', '05/12/2026'], ['currency', 'dollars']]) {
    const r = await cb.put(`/api/tickets/${t1}/dispute`).send({ ...CASE, [k]: v });
    assert.equal(r.status, 400, `${k}=${v}`);
    assert.equal(r.body.field, k);
  }
  assert.equal((await cb.put('/api/tickets/99999/dispute').send(CASE)).status, 404);
  await close();
});

test('chargeback notes are separate from agent notes and show who wrote them', async () => {
  const { cb, agent, t1, close } = await setup();
  const n = await cb.post(`/api/tickets/${t1}/dispute/notes`).send({ body: 'Uploaded tracking + delivery photo to Shopify.' });
  assert.equal(n.status, 201);
  assert.equal((await cb.post(`/api/tickets/${t1}/dispute/notes`).send({ body: '  ' })).status, 400);
  const got = (await agent.get(`/api/tickets/${t1}/dispute`)).body;
  assert.equal(got.dispute.status, 'new', 'a note on a ticket without a case opens one');
  assert.deepEqual(got.notes.map((x) => [x.body, x.author]), [['Uploaded tracking + delivery photo to Shopify.', 'Carla CB']]);
  const t = (await agent.get(`/api/tickets/${t1}`)).body;
  assert.equal(t.notes.length, 0);
  await close();
});

test('agents and view-only users can see cases but not change them', async () => {
  const { agent, viewer, t1, close } = await setup();
  assert.equal((await agent.put(`/api/tickets/${t1}/dispute`).send(CASE)).status, 403);
  assert.equal((await viewer.put(`/api/tickets/${t1}/dispute`).send(CASE)).status, 403);
  assert.equal((await agent.post(`/api/tickets/${t1}/dispute/notes`).send({ body: 'x' })).status, 403);
  assert.equal((await viewer.get(`/api/tickets/${t1}/dispute`)).status, 200);
  await close();
});

test('the case list filters by status and store', async () => {
  const { cb, viewer, t1, t2, close } = await setup();
  await cb.put(`/api/tickets/${t1}/dispute`).send(CASE);
  await cb.put(`/api/tickets/${t2}/dispute`).send({ ...CASE, status: 'won', amount: '30', orderName: '#900' });
  const all = (await viewer.get('/api/disputes')).body.disputes;
  assert.equal(all.length, 2);
  const pend = (await cb.get('/api/disputes?status=pending_docs')).body.disputes;
  assert.deepEqual(pend.map((d) => [d.ticketId, d.subject, d.storeName, d.customer, d.dueDate]), [[t1, 'Chargeback on #4821', 'Purenyx', 'Maria', '2026-12-05']]);
  assert.equal((await cb.get('/api/disputes?storeId=2')).body.disputes[0].ticketId, t2);
  await close();
});

test('the reports dashboard shows the chargeback results', async () => {
  const { cb, admin, pool, t1, t2, close } = await setup();
  const t3 = (await pool.query("insert into tickets (store_id, customer_id, subject) values (1, 1, 'Third') returning id")).rows[0].id;
  await cb.put(`/api/tickets/${t1}/dispute`).send({ ...CASE, status: 'won', amount: '100' });
  await cb.put(`/api/tickets/${t2}/dispute`).send({ ...CASE, status: 'lost', amount: '40' });
  await cb.put(`/api/tickets/${t3}/dispute`).send({ ...CASE, status: 'pending_docs', amount: '25', dueDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10) });
  const today = new Date().toISOString().slice(0, 10);
  const r = (await admin.get(`/api/reports?from=${today}&to=${today}&tz=UTC`)).body.disputes;
  assert.equal(r.opened, 3);
  assert.equal(r.won, 1);
  assert.equal(r.lost, 1);
  assert.equal(r.winRatePct, 50);
  assert.equal(r.amountWon, 100);
  assert.equal(r.amountLost, 40);
  assert.deepEqual(r.openByStatus, { pending_docs: 1 });
  assert.equal(r.dueSoon.length, 1);
  assert.equal(r.dueSoon[0].ticketId, t3);
  await close();
});

test('chargeback team members are not offered as ticket assignees', async () => {
  const { admin, cb, t1, close } = await setup();
  const agents = (await admin.get('/api/agents')).body.agents.map((a) => a.email);
  assert.ok(!agents.includes('cb@example.com'));
  assert.equal((await admin.patch(`/api/tickets/${t1}`).send({ assigneeId: cb.userId })).status, 400);
  await close();
});

test('admins can give someone the chargeback access level', async () => {
  const { admin, close } = await setup();
  const r = await admin.post('/api/users').send({ email: 'disputes@example.com', name: 'Disputes', role: 'chargeback' });
  assert.equal(r.status, 201);
  await close();
});
