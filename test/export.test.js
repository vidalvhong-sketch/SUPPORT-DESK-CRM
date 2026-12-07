import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp, loginAs } from './helpers.js';

const BOM = '﻿';
const rowsOf = (text) => text.replace(BOM, '').trim().split('\n');

async function setup() {
  const ctx = await buildApp();
  const agent = await loginAs(ctx.app, 'agent', 'ana@example.com', 'Ana');
  const q = (sql, v) => ctx.pool.query(sql, v);
  await q("insert into stores (id, name) values (1, 'Purenyx'), (2, 'Seora')");
  await q("insert into customers (id, email, name) values (1, 'maria@example.com', 'Maria'), (2, 'john@example.com', 'John')");
  const t = async (store, cust, channel, subject, created) => (await q(
    'insert into tickets (store_id, customer_id, channel, subject, created_at, last_message_at, assignee_id) values ($1,$2,$3,$4,$5,$5,$6) returning id',
    [store, cust, channel, subject, created, agent.userId])).rows[0].id;
  // A: Nov 10 20:00 UTC = Nov 11 04:00 in Manila
  const A = await t(1, 1, 'email', 'Late night order', '2026-11-10T20:00:00Z');
  const B = await t(2, 2, 'call', 'Phone refund', '2026-11-05T09:00:00Z');
  const C = await t(1, 2, 'email', 'October question', '2026-10-20T09:00:00Z');
  await q("insert into messages (ticket_id, direction, body_text, created_at) values ($1,'in','Where is it?','2026-11-10T20:00:00Z'), ($1,'in','Hello?','2026-11-10T21:00:00Z')", [A]);
  await q("insert into messages (ticket_id, direction, body_text, created_at, sent_by, mode) values ($1,'out','Shipped','2026-11-10T22:30:00Z',$2,'sent')", [A, agent.userId]);
  await q("update tickets set status='closed' where id=$1", [B]);
  await q("update tickets set closed_at='2026-11-20T10:00:00Z' where id=$1", [B]);
  await q("insert into csat_surveys (ticket_id, token, status, rating, answered_at) values ($1, 'tok', 'answered', 4, now())", [B]);
  const N = Object.fromEntries((await q('select id, number from tickets')).rows.map((r) => [r.id, r.number])); // the download shows ticket numbers
  return { ...ctx, agent, A, B, C, N };
}
const url = (p) => '/api/tickets/export.csv?' + new URLSearchParams({ view: 'all', ...p });

test('export has spreadsheet-friendly columns, a BOM for Excel, and a dated file name', async () => {
  const { agent, close } = await setup();
  const res = await agent.get(url({ from: '2026-11-01', to: '2026-11-30', tz: 'UTC' }));
  assert.equal(res.status, 200);
  assert.ok(res.text.startsWith(BOM));
  assert.match(res.headers['content-disposition'], /filename="tickets_2026-11-01_to_2026-11-30\.csv"/);
  const [head] = rowsOf(res.text);
  assert.equal(head, '"Ticket #","Store","Channel","Status","Priority","Assignee","Tags","Customer","Email","Subject","Created","Last activity","Closed","Customer messages","Agent replies","First response (min)","Satisfaction"');
  await close();
});

test('created-date range follows the viewer time zone', async () => {
  const { agent, close } = await setup();
  const utc = rowsOf((await agent.get(url({ from: '2026-11-11', to: '2026-11-11', tz: 'UTC' }))).text);
  assert.equal(utc.length, 1, 'only the header: in UTC the ticket is on Nov 10');
  const manila = rowsOf((await agent.get(url({ from: '2026-11-11', to: '2026-11-11', tz: 'Asia/Manila' }))).text);
  assert.equal(manila.length, 2);
  assert.match(manila[1], /"Late night order","2026-11-11 04:00"/);
  await close();
});

test('counts, first response and satisfaction are filled in', async () => {
  const { agent, A, B, N, close } = await setup();
  const lines = rowsOf((await agent.get(url({ from: '2026-11-01', to: '2026-11-30', tz: 'UTC' }))).text);
  const a = lines.find((l) => l.startsWith(`"${N[A]}",`));
  assert.match(a, /"Late night order","2026-11-10 20:00","2026-11-10 20:00","","2","1","150",""$/);
  const b = lines.find((l) => l.startsWith(`"${N[B]}",`));
  assert.match(b, /"Phone refund","2026-11-05 09:00","2026-11-05 09:00","2026-11-20 10:00","0","0","","4"$/);
  assert.equal(lines.length, 3, 'the October ticket is outside the range');
  await close();
});

test('the range can apply to closed date or last activity instead', async () => {
  const { agent, B, N, close } = await setup();
  const closed = rowsOf((await agent.get(url({ from: '2026-11-20', to: '2026-11-20', tz: 'UTC', dateField: 'closed' }))).text);
  assert.equal(closed.length, 2);
  assert.ok(closed[1].startsWith(`"${N[B]}",`));
  const act = rowsOf((await agent.get(url({ from: '2026-10-01', to: '2026-10-31', tz: 'UTC', dateField: 'activity' }))).text);
  assert.equal(act.length, 2);
  assert.match(act[1], /October question/);
  await close();
});

test('status, store, channel and search filters still apply', async () => {
  const { agent, close } = await setup();
  const range = { from: '2026-10-01', to: '2026-11-30', tz: 'UTC' };
  assert.equal(rowsOf((await agent.get(url({ ...range, view: 'closed' }))).text).length, 2);
  assert.equal(rowsOf((await agent.get(url({ ...range, storeId: '1' }))).text).length, 3);
  assert.equal(rowsOf((await agent.get(url({ ...range, channel: 'call' }))).text).length, 2);
  assert.equal(rowsOf((await agent.get(url({ ...range, q: 'October' }))).text).length, 2);
  await close();
});

test('bad ranges are refused', async () => {
  const { agent, close } = await setup();
  assert.equal((await agent.get(url({ from: 'last week', to: '2026-11-30' }))).status, 400);
  assert.equal((await agent.get(url({ from: '2026-11-30', to: '2026-11-01' }))).status, 400);
  assert.equal((await agent.get(url({ from: '2024-01-01', to: '2026-11-30' }))).status, 400, 'more than a year at once');
  assert.equal((await agent.get(url({ from: '2026-11-01', to: '2026-11-30', tz: 'Nowhere/City' }))).status, 400);
  assert.equal((await agent.get(url({ from: '2026-11-01', to: '2026-11-30', dateField: 'banana' }))).status, 400);
  await close();
});

test('view-only users can download too', async () => {
  const { app, close } = await setup();
  const viewer = await loginAs(app, 'observer', 'tyler@example.com', 'Tyler');
  assert.equal((await viewer.get(url({ from: '2026-11-01', to: '2026-11-30', tz: 'UTC' }))).status, 200);
  await close();
});
