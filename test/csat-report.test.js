import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { buildApp, loginAs } from './helpers.js';

// Ana: 5, 5, 4, 2 (two comments). Ben: 5, 1 (one comment). One rating in October (outside the range).
async function setup() {
  const ctx = await buildApp();
  const admin = await loginAs(ctx.app, 'admin', 'boss@example.com', 'Boss');
  const ana = await loginAs(ctx.app, 'agent', 'ana@example.com', 'Ana');
  const ben = await loginAs(ctx.app, 'agent', 'ben@example.com', 'Ben');
  const q = (sql, v) => ctx.pool.query(sql, v);
  await q("insert into stores (id, name) values (1, 'Purenyx'), (2, 'Seora')");
  await q("insert into customers (id, email, name) values (1, 'maria@example.com', 'Maria'), (2, 'john@example.com', 'John')");
  let n = 0;
  const rate = async (agent, store, rating, comment, at = '2026-11-10T10:00:00Z') => {
    n++;
    const t = (await q('insert into tickets (store_id, customer_id, subject) values ($1, $2, $3) returning id', [store, (n % 2) + 1, `Ticket ${n}`])).rows[0].id;
    await q("insert into csat_surveys (ticket_id, token, agent_id, customer_email, status, rating, comment, answered_at) values ($1, $2, $3, 'x@example.com', 'answered', $4, $5, $6)",
      [t, `tok${n}`, agent, rating, comment, at]);
    return t;
  };
  await rate(ana.userId, 1, 5, 'Super quick, thank you!');
  await rate(ana.userId, 1, 5, null);
  await rate(ana.userId, 2, 4, null);
  await rate(ana.userId, 1, 2, 'Took three days to get an answer.');
  await rate(ben.userId, 2, 5, null);
  await rate(ben.userId, 2, 1, 'Never got my refund.');
  await rate(ben.userId, 2, 3, 'old one', '2026-10-05T10:00:00Z');
  return { ...ctx, admin, ana, ben };
}
const RANGE = 'from=2026-11-01&to=2026-11-30&tz=UTC';

test('stars per agent: count of each star, average, happy % and number of ratings', async () => {
  const { admin, close } = await setup();
  const c = (await admin.get(`/api/reports?${RANGE}`)).body.csat;
  assert.deepEqual(c.stars, { 1: 1, 2: 1, 3: 0, 4: 1, 5: 3 });
  const ana = c.byAgent.find((x) => x.name === 'Ana');
  assert.deepEqual(ana, { id: ana.id, name: 'Ana', count: 4, average: 4, happyPct: 75, comments: 2, stars: { 1: 0, 2: 1, 3: 0, 4: 1, 5: 2 } });
  const ben = c.byAgent.find((x) => x.name === 'Ben');
  assert.deepEqual([ben.count, ben.average, ben.happyPct, ben.stars], [2, 3, 50, { 1: 1, 2: 0, 3: 0, 4: 0, 5: 1 }]);
  await close();
});

test('the feedback list shows every rating with the comment, newest first, and filters', async () => {
  const { admin, ana, close } = await setup();
  const all = (await admin.get(`/api/reports/feedback?${RANGE}`)).body;
  assert.equal(all.total, 6);
  assert.deepEqual(Object.keys(all.items[0]).sort(), ['agent', 'answeredAt', 'comment', 'customer', 'rating', 'store', 'subject', 'ticketId']);
  const anas = (await admin.get(`/api/reports/feedback?${RANGE}&agentId=${ana.userId}`)).body;
  assert.equal(anas.total, 4);
  const low = (await admin.get(`/api/reports/feedback?${RANGE}&stars=1,2`)).body;
  assert.deepEqual(low.items.map((x) => x.rating).sort(), [1, 2]);
  const said = (await admin.get(`/api/reports/feedback?${RANGE}&withComment=true`)).body;
  assert.deepEqual(said.items.map((x) => x.comment).sort(), ['Never got my refund.', 'Super quick, thank you!', 'Took three days to get an answer.']);
  const seora = (await admin.get(`/api/reports/feedback?${RANGE}&storeId=2`)).body;
  assert.equal(seora.total, 3);
  assert.equal((await admin.get(`/api/reports/feedback?${RANGE}&stars=9`)).status, 400);
  await close();
});

test('the feedback list pages through long results', async () => {
  const { admin, close } = await setup();
  const p1 = (await admin.get(`/api/reports/feedback?${RANGE}&pageSize=4`)).body;
  const p2 = (await admin.get(`/api/reports/feedback?${RANGE}&pageSize=4&page=2`)).body;
  assert.equal(p1.items.length, 4);
  assert.equal(p2.items.length, 2);
  assert.equal(p1.total, 6);
  await close();
});

test('only admins and view-only users can see survey results', async () => {
  const { app, ana, close } = await setup();
  const viewer = await loginAs(app, 'observer', 'tyler@example.com', 'Tyler');
  assert.equal((await viewer.get(`/api/reports/feedback?${RANGE}`)).status, 200);
  assert.equal((await ana.get(`/api/reports/feedback?${RANGE}`)).status, 403);
  await close();
});

test('the Excel download has ratings by agent and every survey response', async () => {
  const { admin, close } = await setup();
  const res = await admin.get(`/api/reports.xlsx?${RANGE}`).buffer(true)
    .parse((r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(res.body);
  const byAgent = wb.getWorksheet('Ratings by agent');
  assert.deepEqual(byAgent.getRow(1).values.slice(1), ['Agent', 'Ratings', 'Average', 'Happy (4-5) %', '5 stars', '4 stars', '3 stars', '2 stars', '1 star', 'Comments']);
  const survey = wb.getWorksheet('Survey responses');
  assert.equal(survey.rowCount, 7, 'header + 6 responses');
  await close();
});
