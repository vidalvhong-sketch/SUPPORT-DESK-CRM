import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { buildApp, loginAs } from './helpers.js';
import { ingestMessage } from '../src/mail/ingest.js';

async function setup() {
  const ctx = await buildApp();
  await ctx.pool.query("insert into stores (id, name) values (1,'Purenyx'), (2,'Seora')");
  const r = await ingestMessage(ctx.pool, { clientId: 1, storeId: 1, direction: 'in', providerThreadId: 't1', providerMessageId: 'm1', rfcMessageId: '<1@x>',
    from: { email: 'maria@example.com', name: 'Maria' }, to: 'support@purenyx.co', subject: 'Broken', text: 'Arrived broken', date: new Date('2026-12-01T10:00:00Z') });
  const agent = await loginAs(ctx.app, 'agent', 'ana@example.com', 'Ana');
  const manager = await loginAs(ctx.app, 'manager', 'tyler@example.com', 'Tyler');
  return { ...ctx, agent, manager, ticketId: r.ticketId };
}
const ask = (agent, ticketId, extra = {}) => agent.post(`/api/tickets/${ticketId}/refunds`).send({ amount: '25.00', currency: 'USD', type: 'refund', reason: 'damaged', orderName: '#4821', note: 'Customer sent photo', approval: true, ...extra });

test('an agent asks for approval: it waits, does not count, and shows in the manager’s Waiting list', async () => {
  const { agent, manager, ticketId, close } = await setup();
  const res = await ask(agent, ticketId);
  assert.equal(res.status, 201);
  const panel = (await agent.get(`/api/tickets/${ticketId}/refunds`)).body;
  assert.equal(panel.refunds[0].status, 'requested');
  assert.deepEqual(panel.totals, {});
  const waiting = await manager.get('/api/refund-approvals?status=requested');
  assert.equal(waiting.status, 200);
  const w = waiting.body.requests[0];
  assert.deepEqual([w.ticketNumber, w.storeName, w.customer, w.amount, w.reason, w.orderName, w.note, w.requestedBy], [1001, 'Purenyx', 'Maria', '25.00', 'damaged', '#4821', 'Customer sent photo', 'Ana']);
  assert.equal((await manager.get('/api/refund-approvals/count')).body.waiting, 1);
  await close();
});

test('logging a refund directly still counts straight away', async () => {
  const { agent, ticketId, close } = await setup();
  await agent.post(`/api/tickets/${ticketId}/refunds`).send({ amount: '10.00', currency: 'USD', type: 'refund', reason: 'damaged' });
  const panel = (await agent.get(`/api/tickets/${ticketId}/refunds`)).body;
  assert.equal(panel.refunds[0].status, 'logged');
  assert.deepEqual(panel.totals, { USD: 10 });
  await close();
});

test('manager approves with an optional note; it becomes an internal note; the agent marks it refunded and only then it counts', async () => {
  const { agent, manager, ticketId, pool, close } = await setup();
  const id = (await ask(agent, ticketId)).body.id;
  const ok = await manager.post(`/api/refunds/${id}/decision`).send({ decision: 'approve', note: 'Loyal customer, approved.' });
  assert.equal(ok.status, 200);
  let panel = (await agent.get(`/api/tickets/${ticketId}/refunds`)).body;
  assert.equal(panel.refunds[0].status, 'approved');
  assert.equal(panel.refunds[0].decidedBy, 'Tyler');
  assert.equal(panel.refunds[0].decisionNote, 'Loyal customer, approved.');
  assert.deepEqual(panel.totals, {}, 'approved is not paid out yet');
  const notes = (await pool.query('select n.body, u.name from notes n join users u on u.id=n.author_id where n.ticket_id=$1', [ticketId])).rows;
  assert.equal(notes.length, 1);
  assert.equal(notes[0].name, 'Tyler');
  assert.match(notes[0].body, /Refund approved: 25\.00 USD/);
  assert.match(notes[0].body, /Loyal customer, approved\./);
  assert.equal((await agent.post(`/api/refunds/${id}/refunded`)).status, 200);
  panel = (await agent.get(`/api/tickets/${ticketId}/refunds`)).body;
  assert.equal(panel.refunds[0].status, 'refunded');
  assert.deepEqual(panel.totals, { USD: 25 });
  assert.equal((await manager.post(`/api/refunds/${id}/decision`).send({ decision: 'decline', note: 'x' })).status, 409, 'already decided');
  await close();
});

test('declining needs a reason; a declined request never counts and cannot be marked refunded', async () => {
  const { agent, manager, ticketId, pool, close } = await setup();
  const id = (await ask(agent, ticketId)).body.id;
  assert.equal((await manager.post(`/api/refunds/${id}/decision`).send({ decision: 'decline', note: '  ' })).status, 400);
  assert.equal((await manager.post(`/api/refunds/${id}/decision`).send({ decision: 'decline', note: 'Outside 30-day window.' })).status, 200);
  assert.equal((await agent.post(`/api/refunds/${id}/refunded`)).status, 409);
  const panel = (await agent.get(`/api/tickets/${ticketId}/refunds`)).body;
  assert.equal(panel.refunds[0].status, 'declined');
  assert.deepEqual(panel.totals, {});
  const note = (await pool.query('select body from notes where ticket_id=$1', [ticketId])).rows[0].body;
  assert.match(note, /Refund declined: 25\.00 USD/);
  assert.match(note, /Outside 30-day window\./);
  await close();
});

test('who can do what: agents cannot decide; managers cannot log refunds or reply; admins can decide', async () => {
  const { app, agent, manager, ticketId, close } = await setup();
  const id = (await ask(agent, ticketId)).body.id;
  assert.equal((await agent.post(`/api/refunds/${id}/decision`).send({ decision: 'approve' })).status, 403);
  assert.equal((await manager.post(`/api/tickets/${ticketId}/refunds`).send({ amount: '5.00' })).status, 403);
  assert.equal((await manager.post(`/api/tickets/${ticketId}/notes`).send({ body: 'x' })).status, 403);
  assert.equal((await manager.get(`/api/tickets/${ticketId}`)).status, 200, 'managers can read tickets');
  assert.equal((await manager.get('/api/reports?from=2026-12-01&to=2026-12-31')).status, 200, 'and reports');
  assert.equal((await agent.get('/api/refund-approvals')).status, 403);
  const admin = await loginAs(app, 'admin');
  assert.equal((await admin.post(`/api/refunds/${id}/decision`).send({ decision: 'approve' })).status, 200);
  await close();
});

test('an agent can cancel their own waiting request', async () => {
  const { agent, ticketId, close } = await setup();
  const id = (await ask(agent, ticketId)).body.id;
  assert.equal((await agent.delete(`/api/refunds/${id}`)).status, 204);
  assert.equal((await agent.get(`/api/tickets/${ticketId}/refunds`)).body.refunds.length, 0);
  await close();
});

test('the approvals download is an Excel file with every request, its decision and totals, filtered by dates and store', async () => {
  const { agent, manager, ticketId, close } = await setup();
  const a = (await ask(agent, ticketId)).body.id;
  const b = (await ask(agent, ticketId, { amount: '40.00', reason: 'not_received' })).body.id;
  await ask(agent, ticketId, { amount: '5.00' });
  await manager.post(`/api/refunds/${a}/decision`).send({ decision: 'approve', note: 'ok' });
  await manager.post(`/api/refunds/${b}/decision`).send({ decision: 'decline', note: 'No proof' });
  const today = new Date().toISOString().slice(0, 10);
  const res = await manager.get(`/api/refund-approvals.xlsx?from=${today}&to=${today}&storeId=1`).buffer(true).parse((r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /spreadsheetml/);
  assert.match(res.headers['content-disposition'], /refund-approvals/);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(res.body);
  const reqs = wb.getWorksheet('Requests');
  assert.equal(reqs.rowCount, 4);
  const header = reqs.getRow(1).values.slice(1);
  for (const col of ['Ticket #', 'Store', 'Customer', 'Amount', 'Currency', 'Reason', 'Status', 'Requested by', 'Decided by', 'Manager note']) assert.ok(header.includes(col), col);
  const summary = wb.getWorksheet('Summary');
  const text = JSON.stringify(summary.getSheetValues());
  assert.match(text, /Waiting/);
  assert.match(text, /Declined/);
  const other = await manager.get(`/api/refund-approvals?status=all&storeId=2`);
  assert.equal(other.body.requests.length, 0);
  await close();
});

test('people can be given the Store manager role', async () => {
  const { app, close } = await setup();
  const admin = await loginAs(app, 'admin');
  const r = await admin.post('/api/users').send({ email: 'boss@purenyx.co', role: 'manager' });
  assert.equal(r.status, 201);
  await close();
});
