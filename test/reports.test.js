import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp, loginAs } from './helpers.js';

// Fixed timeline on 2026-11-10 (UTC):
//  A (Purenyx, email): in 09:00, Ana replies 09:30, closed 11:00   -> FRT 30 min, resolution 120 min
//  B (Seora, email):   in 09:00, Ben replies 10:30, still open      -> FRT 90 min
//  C (Purenyx, call):  logged by Ana 20:00 (out only; 04:00 on the 11th in Manila) -> no FRT
//  D (Purenyx, email): created 2026-10-01, outside the range
async function setup() {
  const ctx = await buildApp();
  const admin = await loginAs(ctx.app, 'admin', 'boss@example.com', 'Boss');
  const ana = await loginAs(ctx.app, 'agent', 'ana@example.com', 'Ana');
  const ben = await loginAs(ctx.app, 'agent', 'ben@example.com', 'Ben');
  const obs = await loginAs(ctx.app, 'observer', 'tyler@example.com', 'Tyler');
  const q = (sql, v) => ctx.pool.query(sql, v);
  await q("insert into stores (id, name) values (1, 'Purenyx'), (2, 'Seora')");
  await q("insert into customers (id, email, name) values (1, 'maria@example.com', 'Maria'), (2, 'john@example.com', 'John')");
  const t = async (store, channel, created, assignee, status = 'open') => (await q(
    'insert into tickets (store_id, customer_id, channel, subject, created_at, assignee_id, status) values ($1, 1, $2, $3, $4, $5, $6) returning id',
    [store, channel, `${channel} ${created}`, created, assignee, status])).rows[0].id;
  const msg = (ticket, dir, at, by = null) => q("insert into messages (ticket_id, direction, body_text, created_at, sent_by, mode) values ($1, $2, 'x', $3, $4, $5)",
    [ticket, dir, at, by, dir === 'out' ? 'sent' : null]);

  const A = await t(1, 'email', '2026-11-10T09:00:00Z', ana.userId);
  await msg(A, 'in', '2026-11-10T09:00:00Z'); await msg(A, 'out', '2026-11-10T09:30:00Z', ana.userId);
  await q("update tickets set status='closed' where id=$1", [A]);
  await q("update tickets set closed_at='2026-11-10T11:00:00Z' where id=$1", [A]);
  const B = await t(2, 'email', '2026-11-10T09:00:00Z', ben.userId);
  await msg(B, 'in', '2026-11-10T09:00:00Z'); await msg(B, 'out', '2026-11-10T10:30:00Z', ben.userId);
  const C = await t(1, 'call', '2026-11-10T20:00:00Z', ana.userId);
  await msg(C, 'out', '2026-11-10T20:00:00Z', ana.userId);
  const D = await t(1, 'email', '2026-10-01T09:00:00Z', ana.userId);
  await msg(D, 'in', '2026-10-01T09:00:00Z'); await msg(D, 'out', '2026-10-01T09:05:00Z', ana.userId);

  await q("insert into policy_checks (ticket_id, kind, result, created_by, outcome, created_at) values ($1, 'qa', '{\"verdict\":\"pass\"}', $2, 'sent', '2026-11-10T09:29:00Z'), ($3, 'qa', '{\"verdict\":\"review\"}', $4, 'sent_with_issues', '2026-11-10T10:29:00Z')",
    [A, ana.userId, B, ben.userId]);
  await q("insert into csat_surveys (ticket_id, token, agent_id, customer_email, status, rating, comment, sent_at, answered_at) values ($1, 'tok-a', $2, 'maria@example.com', 'answered', 5, 'Super fast!', '2026-11-10T12:00:00Z', '2026-11-10T13:00:00Z'), ($3, 'tok-b', $4, 'john@example.com', 'answered', 2, null, '2026-11-10T12:00:00Z', '2026-11-10T14:00:00Z')",
    [A, ana.userId, B, ben.userId]);
  return { ...ctx, admin, ana, ben, obs, A, B };
}
const RANGE = 'from=2026-11-01&to=2026-11-30&tz=UTC';

test('admins and observers can see reports; agents cannot', async () => {
  const { admin, obs, ana, close } = await setup();
  assert.equal((await admin.get(`/api/reports?${RANGE}`)).status, 200);
  assert.equal((await obs.get(`/api/reports?${RANGE}`)).status, 200);
  assert.equal((await ana.get(`/api/reports?${RANGE}`)).status, 403);
  await close();
});

test('summary numbers for the range', async () => {
  const { admin, close } = await setup();
  const r = (await admin.get(`/api/reports?${RANGE}`)).body;
  assert.equal(r.summary.created, 3);
  assert.equal(r.summary.closed, 1);
  assert.equal(r.summary.replies, 3);
  assert.equal(r.summary.firstResponseMedianMinutes, 60);
  assert.equal(r.summary.resolutionMedianMinutes, 120);
  assert.equal(r.summary.openNow, 3, 'B, C and D are not closed');
  await close();
});

test('per agent, per store and per channel', async () => {
  const { admin, close } = await setup();
  const r = (await admin.get(`/api/reports?${RANGE}`)).body;
  const ana = r.byAgent.find((a) => a.name === 'Ana');
  const ben = r.byAgent.find((a) => a.name === 'Ben');
  assert.deepEqual({ replies: ana.replies, closed: ana.closed, frt: ana.firstResponseMedianMinutes, qaChecks: ana.qaChecks, qaOverrides: ana.qaOverrides, csatAvg: ana.csatAvg, csatCount: ana.csatCount },
    { replies: 2, closed: 1, frt: 30, qaChecks: 1, qaOverrides: 0, csatAvg: 5, csatCount: 1 });
  assert.deepEqual({ replies: ben.replies, frt: ben.firstResponseMedianMinutes, qaOverrides: ben.qaOverrides, csatAvg: ben.csatAvg }, { replies: 1, frt: 90, qaOverrides: 1, csatAvg: 2 });
  assert.deepEqual(r.byStore.map((s) => [s.name, s.created, s.firstResponseMedianMinutes]).sort(), [['Purenyx', 2, 30], ['Seora', 1, 90]]);
  assert.deepEqual(r.byChannel.map((c) => [c.channel, c.created]).sort(), [['call', 1], ['email', 2]]);
  await close();
});

test('QA and CSAT totals', async () => {
  const { admin, close } = await setup();
  const r = (await admin.get(`/api/reports?${RANGE}`)).body;
  assert.deepEqual(r.qa, { checks: 2, passed: 1, sentWithIssues: 1 });
  assert.equal(r.csat.count, 2);
  assert.equal(r.csat.average, 3.5);
  assert.equal(r.csat.satisfiedPct, 50);
  assert.deepEqual(r.csat.recent.map((x) => [x.rating, x.comment]), [[2, null], [5, 'Super fast!']]);
  await close();
});

test('a store filter narrows everything', async () => {
  const { admin, close } = await setup();
  const r = (await admin.get(`/api/reports?${RANGE}&storeId=2`)).body;
  assert.equal(r.summary.created, 1);
  assert.equal(r.summary.firstResponseMedianMinutes, 90);
  assert.equal(r.csat.count, 1);
  await close();
});

test('daily volume uses the viewer time zone', async () => {
  const { admin, close } = await setup();
  const busy = (days) => days.filter((d) => d.created).map((d) => [d.day, d.created]);
  const utc = (await admin.get(`/api/reports?${RANGE}`)).body.daily;
  assert.deepEqual(busy(utc), [['2026-11-10', 3]]);
  assert.equal(utc.length, 30, 'one entry per day, including empty days');
  const manila = (await admin.get('/api/reports?from=2026-11-01&to=2026-11-30&tz=Asia/Manila')).body.daily;
  assert.deepEqual(busy(manila), [['2026-11-10', 2], ['2026-11-11', 1]]);
  await close();
});

test('bad dates or time zone are rejected', async () => {
  const { admin, close } = await setup();
  assert.equal((await admin.get('/api/reports?from=yesterday&to=2026-11-30')).status, 400);
  assert.equal((await admin.get('/api/reports?from=2026-11-01&to=2026-11-30&tz=Mars/Base')).status, 400);
  assert.equal((await admin.get('/api/reports?from=2026-11-30&to=2026-11-01')).status, 400);
  await close();
});
