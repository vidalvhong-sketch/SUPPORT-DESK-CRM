import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { buildApp, loginAs } from './helpers.js';

async function setup() {
  const ctx = await buildApp();
  const admin = await loginAs(ctx.app, 'admin', 'boss@example.com', 'Boss');
  const ana = await loginAs(ctx.app, 'agent', 'ana@example.com', 'Ana');
  const ben = await loginAs(ctx.app, 'agent', 'ben@example.com', 'Ben');
  const viewer = await loginAs(ctx.app, 'observer', 'tyler@example.com', 'Tyler');
  return { ...ctx, admin, ana, ben, viewer };
}

test('people set their own status: online, break, meeting, unavailable, back office', async () => {
  const { ana, close } = await setup();
  for (const s of ['break', 'meeting', 'unavailable', 'back_office', 'online']) {
    const r = await ana.put('/api/me/status').send({ status: s });
    assert.equal(r.status, 200, s);
    assert.equal(r.body.status, s);
  }
  assert.equal((await ana.put('/api/me/status').send({ status: 'sleeping' })).status, 400);
  assert.equal((await ana.get('/api/me/status')).body.status, 'online');
  await close();
});

test('the team view shows each person, their status, and whether they are online now', async () => {
  const { admin, ana, ben, pool, close } = await setup();
  await ana.post('/api/me/heartbeat');
  await ana.put('/api/me/status').send({ status: 'break' });
  await ben.post('/api/me/heartbeat');
  await pool.query("update users set last_seen_at = now() - interval '5 minutes' where email='ben@example.com'");
  const team = (await admin.get('/api/team')).body.team;
  const a = team.find((x) => x.name === 'Ana');
  const b = team.find((x) => x.name === 'Ben');
  assert.deepEqual([a.status, a.online], ['break', true]);
  assert.ok(a.since);
  assert.deepEqual([b.online, b.shown], [false, 'offline'], 'no heartbeat for 5 minutes = offline, whatever they picked');
  assert.equal(a.shown, 'break');
  await close();
});

test('admins and view-only users can see the team; agents cannot', async () => {
  const { admin, viewer, ana, close } = await setup();
  assert.equal((await admin.get('/api/team')).status, 200);
  assert.equal((await viewer.get('/api/team')).status, 200);
  assert.equal((await ana.get('/api/team')).status, 403);
  await close();
});

test('time in each status is logged; time while the desk was closed is not counted', async () => {
  const { admin, ana, pool, close } = await setup();
  const id = ana.userId;
  const q = (sql, v) => pool.query(sql, v);
  // Ana: online 09:00-10:00, break 10:00-10:15, back office 10:15-11:00 (desk closed at 11:00)
  await q(`insert into status_log (user_id, status, started_at, ended_at) values
    ($1, 'online', '2026-11-10T09:00:00Z', '2026-11-10T10:00:00Z'),
    ($1, 'break', '2026-11-10T10:00:00Z', '2026-11-10T10:15:00Z'),
    ($1, 'back_office', '2026-11-10T10:15:00Z', '2026-11-10T11:00:00Z')`, [id]);
  const r = (await admin.get('/api/reports?from=2026-11-10&to=2026-11-10&tz=UTC')).body.statusTime;
  const a = r.find((x) => x.name === 'Ana');
  assert.deepEqual(a.minutes, { online: 60, break: 15, meeting: 0, unavailable: 0, back_office: 45 });
  await close();
});

test('changing status closes the previous period and opens a new one', async () => {
  const { ana, pool, close } = await setup();
  await ana.post('/api/me/heartbeat');
  await ana.put('/api/me/status').send({ status: 'meeting' });
  await ana.put('/api/me/status').send({ status: 'online' });
  const rows = (await pool.query('select status, ended_at is null as open from status_log where user_id=$1 order by id', [ana.userId])).rows;
  assert.deepEqual(rows.map((x) => [x.status, x.open]), [['online', false], ['meeting', false], ['online', true]]);
  await close();
});

test('coming back after being away starts a new period instead of counting the gap', async () => {
  const { ana, pool, close } = await setup();
  await ana.post('/api/me/heartbeat');
  await pool.query("update users set last_seen_at = now() - interval '2 hours' where id=$1", [ana.userId]);
  await pool.query("update status_log set started_at = now() - interval '3 hours' where user_id=$1", [ana.userId]);
  await ana.post('/api/me/heartbeat');
  const rows = (await pool.query("select status, ended_at is null as open, round(extract(epoch from (coalesce(ended_at, now()) - started_at)) / 60) mins from status_log where user_id=$1 order by id", [ana.userId])).rows;
  assert.equal(rows.length, 2);
  assert.equal(rows[0].open, false);
  assert.equal(Number(rows[0].mins), 60, 'first period ends when they were last seen');
  assert.equal(rows[1].open, true);
  await close();
});

test('signing out ends the current status period', async () => {
  const { ana, pool, close } = await setup();
  await ana.post('/api/me/heartbeat');
  await ana.post('/auth/logout');
  const open = (await pool.query('select count(*)::int n from status_log where user_id=$1 and ended_at is null', [ana.userId])).rows[0].n;
  assert.equal(open, 0);
  await close();
});

test('the report downloads as an Excel workbook with a sheet per section', async () => {
  const { admin, ana, close } = await setup();
  const res = await admin.get('/api/reports.xlsx?from=2026-11-01&to=2026-11-30&tz=UTC').buffer(true)
    .parse((r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /spreadsheetml/);
  assert.match(res.headers['content-disposition'], /filename="report_2026-11-01_to_2026-11-30\.xlsx"/);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(res.body);
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Summary', 'Per day', 'Agents', 'Status time', 'Stores', 'Channels', 'Refunds', 'Chargebacks', 'Ratings by agent', 'Survey responses']);
  assert.equal(wb.getWorksheet('Summary').getCell('A1').value, 'Report');
  assert.equal((await ana.get('/api/reports.xlsx?from=2026-11-01&to=2026-11-30')).status, 403);
  assert.equal((await admin.get('/api/reports.xlsx?from=bad&to=2026-11-30')).status, 400);
  await close();
});
