import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { buildApp, loginAs } from './helpers.js';
import { ingestMessage } from '../src/mail/ingest.js';
import { sendDueSurveys } from '../src/csat/job.js';
import { simpleParser } from 'mailparser';

const ENV = { SEND_MODE: 'live' };
const JOB_ENV = { PUBLIC_URL: 'https://desk.example.com' }; // only the job: an https PUBLIC_URL makes the app's cookies secure-only

async function setup({ enabled = true, env = {} } = {}) {
  const sent = [];
  const mail = { smtpSend: async (inbox, raw) => { sent.push(String(raw)); } };
  const ctx = await buildApp({ mail, env: { ...ENV, ...env } });
  await ctx.pool.query("insert into stores (id, name) values (1, 'Purenyx')");
  await ctx.pool.query("insert into inboxes (store_id, provider, address, smtp_host, smtp_port, username, password_enc) values (1, 'forward', 'support@purenyx.co', 'smtp.x', 465, 'u', 'p')");
  await ctx.pool.query("update branding set company_name='Purenyx Support', csat_enabled=$1, csat_delay_minutes=60", [enabled]);
  const agent = await loginAs(ctx.app, 'agent', 'ana@example.com', 'Ana');
  const { ticketId } = await ingestMessage(ctx.pool, { clientId: 1, storeId: 1, direction: 'in', rfcMessageId: '<s1@x>', from: { email: 'maria@example.com', name: 'Maria' },
    to: 'support@purenyx.co', subject: 'Where is my order?', text: 'Hi', date: new Date() });
  const closeAgo = async (minutes, id = ticketId) => {
    await ctx.pool.query("update tickets set status='closed' where id=$1", [id]);
    await ctx.pool.query("update tickets set closed_at = now() - make_interval(mins => $2) where id=$1", [id, minutes]);
  };
  const run = () => sendDueSurveys({ pool: ctx.pool, mail, env: { ...ENV, ...JOB_ENV, ...env } });
  return { ...ctx, agent, ticketId, sent, closeAgo, run };
}

test('closing a ticket records when; reopening clears it', async () => {
  const { pool, agent, ticketId, close } = await setup();
  await agent.patch(`/api/tickets/${ticketId}`).send({ status: 'closed' });
  assert.ok((await pool.query('select closed_at from tickets where id=$1', [ticketId])).rows[0].closed_at);
  await agent.patch(`/api/tickets/${ticketId}`).send({ status: 'open' });
  assert.equal((await pool.query('select closed_at from tickets where id=$1', [ticketId])).rows[0].closed_at, null);
  await close();
});

test('a survey email goes out once, after the delay, in the same email thread', async () => {
  const { pool, ticketId, sent, closeAgo, run, close } = await setup();
  await closeAgo(61);
  assert.equal(await run(), 1);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^Subject: How did we do\?/m);
  assert.match(sent[0], /^To: maria@example\.com/m);
  assert.match(sent[0], /^In-Reply-To: <s1@x>/m);
  const s = (await pool.query('select token, status from csat_surveys where ticket_id=$1', [ticketId])).rows[0];
  assert.equal(s.status, 'sent');
  assert.match(s.token, /^[A-Za-z0-9_-]{32,}$/);
  const parsed = await simpleParser(sent[0]);
  assert.ok(parsed.text.includes(`https://desk.example.com/csat/${s.token}?r=5`));
  assert.ok(parsed.html.includes(`https://desk.example.com/csat/${s.token}?r=1`));
  assert.equal(await run(), 0);
  assert.equal(sent.length, 1);
  await close();
});

test('no survey before the delay, when switched off, in test mode, for reopened or phone tickets', async () => {
  let ctx = await setup();
  await ctx.closeAgo(30);
  assert.equal(await ctx.run(), 0);
  await ctx.pool.query("update tickets set status='open' where id=$1", [ctx.ticketId]);
  await ctx.pool.query("update tickets set closed_at = now() - interval '2 hours' where id=$1", [ctx.ticketId]);
  assert.equal(await ctx.run(), 0, 'reopened');
  const call = (await ctx.pool.query("insert into tickets (store_id, customer_id, channel, subject) select 1, customer_id, 'call', 'Call' from tickets where id=$1 returning id", [ctx.ticketId])).rows[0].id;
  await ctx.closeAgo(120, call);
  assert.equal(await ctx.run(), 0, 'phone ticket');
  await ctx.close();

  ctx = await setup({ enabled: false });
  await ctx.closeAgo(120);
  assert.equal(await ctx.run(), 0, 'disabled');
  await ctx.close();

  ctx = await setup({ env: { SEND_MODE: 'draft' } });
  await ctx.closeAgo(120);
  assert.equal(await ctx.run(), 0, 'test mode');
  assert.equal(ctx.sent.length, 0);
  await ctx.close();
});

test('the survey is credited to the assignee, or else the last agent who replied', async () => {
  const { pool, agent, ticketId, closeAgo, run, close } = await setup();
  await pool.query("insert into messages (ticket_id, direction, body_text, sent_by, mode) values ($1, 'out', 'On its way', $2, 'sent')", [ticketId, agent.userId]);
  await closeAgo(90);
  await run();
  assert.equal((await pool.query('select agent_id from csat_surveys where ticket_id=$1', [ticketId])).rows[0].agent_id, agent.userId);
  await close();
});

test('customers rate on a public page and can add a comment', async () => {
  const { app, pool, ticketId, closeAgo, run, close } = await setup();
  await closeAgo(61);
  await run();
  const { token } = (await pool.query('select token from csat_surveys where ticket_id=$1', [ticketId])).rows[0];

  const page = await request(app).get(`/csat/${token}?r=4`);
  assert.equal(page.status, 200);
  assert.match(page.text, /Purenyx Support/);
  assert.match(page.text, /value="4" checked/);
  assert.equal((await pool.query('select rating from csat_surveys where token=$1', [token])).rows[0].rating, null, 'opening the link alone does not record a rating');

  const saved = await request(app).post(`/csat/${token}`).type('form').send({ rating: '2', comment: 'Took <b>three</b> days' });
  assert.equal(saved.status, 200);
  assert.match(saved.text, /Thank you/);
  const row = (await pool.query('select rating, comment, status from csat_surveys where token=$1', [token])).rows[0];
  assert.deepEqual(row, { rating: 2, comment: 'Took <b>three</b> days', status: 'answered' });

  assert.equal((await request(app).post(`/csat/${token}`).type('form').send({ rating: '9' })).status, 400);
  assert.equal((await request(app).get('/csat/not-a-real-token')).status, 404);
  const again = await request(app).get(`/csat/${token}`);
  assert.doesNotMatch(again.text, /<b>three<\/b>/, 'comment is escaped');
  await close();
});

test('admins switch surveys on and set the delay', async () => {
  const { app, close } = await setup({ enabled: false });
  const pub = await request(app).get('/api/branding');
  assert.equal(pub.body.csatEnabled, false);
  assert.equal(pub.body.csatDelayMinutes, 60);
  const admin = await loginAs(app, 'admin');
  assert.equal((await admin.put('/api/branding').field('csatEnabled', 'true').field('csatDelayMinutes', '120')).status, 200);
  const after = (await request(app).get('/api/branding')).body;
  assert.equal(after.csatEnabled, true);
  assert.equal(after.csatDelayMinutes, 120);
  assert.equal((await admin.put('/api/branding').field('csatDelayMinutes', '-5')).status, 400);
  await close();
});
