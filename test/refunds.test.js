import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp, loginAs } from './helpers.js';

async function setup() {
  const ctx = await buildApp();
  const admin = await loginAs(ctx.app, 'admin', 'boss@example.com', 'Boss');
  const ana = await loginAs(ctx.app, 'agent', 'ana@example.com', 'Ana');
  const ben = await loginAs(ctx.app, 'agent', 'ben@example.com', 'Ben');
  const cb = await loginAs(ctx.app, 'chargeback', 'cb@example.com', 'Carla');
  const viewer = await loginAs(ctx.app, 'observer', 'tyler@example.com', 'Tyler');
  await ctx.pool.query("insert into stores (id, name) values (1, 'Purenyx'), (2, 'Seora')");
  await ctx.pool.query("insert into customers (id, email, name) values (1, 'maria@example.com', 'Maria')");
  const t = async (store) => (await ctx.pool.query("insert into tickets (store_id, customer_id, subject) values ($1, 1, 'Broken bottle') returning id", [store])).rows[0].id;
  return { ...ctx, admin, ana, ben, cb, viewer, t1: await t(1), t2: await t(2) };
}
const R = { amount: '25.50', currency: 'USD', type: 'refund', reason: 'damaged', orderName: '#4821', note: 'Bottle cracked in transit' };

test('agents log a refund on a ticket and see the ticket total', async () => {
  const { ana, t1, close } = await setup();
  assert.equal((await ana.post(`/api/tickets/${t1}/refunds`).send(R)).status, 201);
  assert.equal((await ana.post(`/api/tickets/${t1}/refunds`).send({ ...R, amount: '10', reason: 'late_delivery', note: '' })).status, 201);
  const r = (await ana.get(`/api/tickets/${t1}/refunds`)).body;
  assert.equal(r.refunds.length, 2);
  assert.deepEqual(r.refunds.map((x) => [x.amount, x.reason, x.by]), [['25.50', 'damaged', 'Ana'], ['10.00', 'late_delivery', 'Ana']]);
  assert.deepEqual(r.totals, { USD: 35.5 });
  await close();
});

test('store credit is logged but kept apart from money refunded', async () => {
  const { ana, t1, close } = await setup();
  await ana.post(`/api/tickets/${t1}/refunds`).send(R);
  await ana.post(`/api/tickets/${t1}/refunds`).send({ ...R, type: 'store_credit', amount: '15' });
  const r = (await ana.get(`/api/tickets/${t1}/refunds`)).body;
  assert.deepEqual(r.totals, { USD: 25.5 });
  assert.deepEqual(r.storeCredit, { USD: 15 });
  await close();
});

test('bad refund values are refused', async () => {
  const { ana, t1, close } = await setup();
  for (const [k, v] of [['amount', '0'], ['amount', '-3'], ['amount', 'ten'], ['amount', ''], ['currency', 'usd$'], ['type', 'gift'], ['reason', 'because']]) {
    const r = await ana.post(`/api/tickets/${t1}/refunds`).send({ ...R, [k]: v });
    assert.equal(r.status, 400, `${k}=${v}`);
    assert.equal(r.body.field, k);
  }
  assert.equal((await ana.post('/api/tickets/9999/refunds').send(R)).status, 404);
  await close();
});

test('who can add and remove refunds', async () => {
  const { ana, ben, admin, cb, viewer, t1, close } = await setup();
  assert.equal((await cb.post(`/api/tickets/${t1}/refunds`).send(R)).status, 403);
  assert.equal((await viewer.post(`/api/tickets/${t1}/refunds`).send(R)).status, 403);
  assert.equal((await cb.get(`/api/tickets/${t1}/refunds`)).status, 200);
  const id = (await ana.post(`/api/tickets/${t1}/refunds`).send(R)).body.id;
  assert.equal((await ben.delete(`/api/refunds/${id}`)).status, 403, 'not your entry');
  assert.equal((await ana.delete(`/api/refunds/${id}`)).status, 204, 'your own entry, fixing a mistake');
  const id2 = (await ana.post(`/api/tickets/${t1}/refunds`).send(R)).body.id;
  assert.equal((await admin.delete(`/api/refunds/${id2}`)).status, 204);
  assert.equal((await ana.get(`/api/tickets/${t1}/refunds`)).body.refunds.length, 0);
  await close();
});

test('the dashboard shows refunds per day, per agent, per store and per reason', async () => {
  const { ana, ben, admin, pool, t1, t2, close } = await setup();
  await ana.post(`/api/tickets/${t1}/refunds`).send(R);
  await ben.post(`/api/tickets/${t2}/refunds`).send({ ...R, amount: '40', reason: 'not_received' });
  await ana.post(`/api/tickets/${t1}/refunds`).send({ ...R, type: 'store_credit', amount: '5' });
  const old = (await ana.post(`/api/tickets/${t1}/refunds`).send({ ...R, amount: '99' })).body.id;
  await pool.query("update refunds set created_at = now() - interval '40 days' where id=$1", [old]);
  const today = new Date().toISOString().slice(0, 10);
  const r = (await admin.get(`/api/reports?from=${today}&to=${today}&tz=UTC`)).body.refunds;
  assert.deepEqual(r.total, { USD: 65.5 });
  assert.equal(r.count, 2);
  assert.deepEqual(r.storeCredit, { USD: 5 });
  assert.deepEqual(r.today, { USD: 65.5 });
  assert.deepEqual(r.daily, [{ day: today, currency: 'USD', amount: 65.5, count: 2 }]);
  assert.deepEqual(r.byAgent.map((x) => [x.name, x.currency, x.amount, x.count]).sort(), [['Ana', 'USD', 25.5, 1], ['Ben', 'USD', 40, 1]]);
  assert.deepEqual(r.byStore.map((x) => [x.name, x.amount]).sort(), [['Purenyx', 25.5], ['Seora', 40]]);
  assert.deepEqual(r.byReason.map((x) => [x.reason, x.amount]).sort(), [['damaged', 25.5], ['not_received', 40]]);
  const s = (await admin.get(`/api/reports?from=${today}&to=${today}&tz=UTC&storeId=2`)).body.refunds;
  assert.deepEqual(s.total, { USD: 40 });
  await close();
});

test('chargeback panel tracks amount won, amount lost and pending amount', async () => {
  const { cb, admin, t1, t2, close } = await setup();
  const t3 = t1 + 100;
  await cb.put(`/api/tickets/${t1}/dispute`).send({ status: 'won', amount: '100', currency: 'USD', amountLost: '15' });
  await cb.put(`/api/tickets/${t2}/dispute`).send({ status: 'lost', amount: '40', currency: 'USD' });
  const d1 = (await cb.get(`/api/tickets/${t1}/dispute`)).body.dispute;
  assert.equal(d1.amountWon, '100.00', 'won fills the won amount from the disputed amount');
  assert.equal(d1.amountLost, '15.00', 'fees lost can be recorded on a won case');
  const d2 = (await cb.get(`/api/tickets/${t2}/dispute`)).body.dispute;
  assert.equal(d2.amountLost, '40.00');
  assert.equal(d2.amountWon, null);
  await cb.put(`/api/tickets/${t2}/dispute`).send({ amountWon: '10' });
  assert.equal((await cb.get(`/api/tickets/${t2}/dispute`)).body.dispute.amountWon, '10.00', 'partial win can be typed in');
  assert.equal((await cb.put(`/api/tickets/${t2}/dispute`).send({ amountLost: '-1' })).body.field, 'amountLost');
  assert.equal(t3 > 0, true);
  const today = new Date().toISOString().slice(0, 10);
  const r = (await admin.get(`/api/reports?from=${today}&to=${today}&tz=UTC`)).body.disputes;
  assert.equal(r.amountWon, 110);
  assert.equal(r.amountLost, 55);
  await close();
});

test('pending chargeback amount is the disputed amount of open cases', async () => {
  const { cb, admin, pool, t1, t2, close } = await setup();
  await cb.put(`/api/tickets/${t1}/dispute`).send({ status: 'pending_docs', amount: '60.25', currency: 'USD' });
  await cb.put(`/api/tickets/${t2}/dispute`).send({ status: 'under_review', amount: '20', currency: 'USD' });
  const t3 = (await pool.query("insert into tickets (store_id, customer_id, subject) values (1, 1, 'x') returning id")).rows[0].id;
  await cb.put(`/api/tickets/${t3}/dispute`).send({ status: 'won', amount: '500', currency: 'USD' });
  const today = new Date().toISOString().slice(0, 10);
  const r = (await admin.get(`/api/reports?from=${today}&to=${today}&tz=UTC`)).body.disputes;
  assert.equal(r.amountPending, 80.25);
  await close();
});
