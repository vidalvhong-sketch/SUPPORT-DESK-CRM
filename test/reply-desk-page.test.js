import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp, loginAs } from './helpers.js';
import { ingestMessage } from '../src/mail/ingest.js';

// AI stub: remembers the prompt; returns a reply with checks.
function stubAi() {
  const calls = [];
  return { calls, complete: async (p) => { calls.push(p); return 'Hi Maria,\n\nYour replacement ships today.\n\nKind regards,\nAna\n===CHECKS===\n- Issue: damaged bottle - answered\n- Confirm the address'; } };
}

async function setup({ ai = stubAi(), env } = {}) {
  const ctx = await buildApp({ ai, env, shopifyFetch: async () => { throw new Error('no shopify in this test'); } });
  const { pool } = ctx;
  await pool.query("insert into stores (id, name) values (1,'Purenyx')");
  await pool.query("insert into policies (client_id, store_id, section, body) values (1,1,'Returns','Free replacement for damaged items within 14 days.')");
  const r = await ingestMessage(pool, { clientId: 1, storeId: 1, direction: 'in', providerThreadId: 't1', providerMessageId: 'm1', rfcMessageId: '<1@x>',
    from: { email: 'maria@example.com', name: 'Maria Santos' }, to: 'support@purenyx.co', subject: 'Broken bottle', text: 'My bottle arrived broken.', date: new Date('2026-12-01T10:00:00Z') });
  const agent = await loginAs(ctx.app, 'agent', 'ana@example.com', 'Ana');
  await pool.query("insert into messages (ticket_id, direction, body_text, sent_by, mode, created_at) values ($1,'out','Sorry! Can you send a photo?',$2,'sent','2026-12-01T11:00:00Z')", [r.ticketId, agent.userId]);
  await ingestMessage(pool, { clientId: 1, storeId: 1, direction: 'in', providerThreadId: 't1', providerMessageId: 'm2', rfcMessageId: '<2@x>', inReplyTo: '<1@x>',
    from: { email: 'maria@example.com', name: 'Maria Santos' }, to: 'support@purenyx.co', subject: 'Re: Broken bottle', text: 'Photo attached.\n\nOn Mon, Dec 1 Support wrote:\n> Sorry! Can you send a photo?', date: new Date('2026-12-01T12:00:00Z') });
  return { ...ctx, ai, agent, ticketId: r.ticketId };
}

test('context fills the desk from the ticket: thread, latest customer message, our previous reply, name and policies', async () => {
  const { agent, ticketId, close } = await setup();
  const res = await agent.get(`/api/reply-desk/context?ticketId=${ticketId}`);
  assert.equal(res.status, 200);
  const c = res.body;
  assert.equal(c.ticket.number, 1001);
  assert.equal(c.ticket.storeName, 'Purenyx');
  assert.equal(c.customerName, 'Maria');
  assert.equal(c.customerMessage, 'Photo attached.');
  assert.equal(c.previousReply, 'Sorry! Can you send a photo?');
  assert.deepEqual(c.thread.map((m) => [m.direction, m.body]), [['in', 'My bottle arrived broken.'], ['out', 'Sorry! Can you send a photo?'], ['in', 'Photo attached.']]);
  assert.deepEqual(c.policies, [{ section: 'Returns', body: 'Free replacement for damaged items within 14 days.' }]);
  await close();
});

test('generate uses the whole thread, policies, saved rules, the note, reply type and length, and splits out the checks', async () => {
  const { agent, ai, ticketId, close } = await setup();
  assert.equal((await agent.post('/api/reply-desk/rules').send({ storeId: 1, text: 'Always offer a replacement before a refund.' })).status, 201);
  const res = await agent.post('/api/reply-desk/generate').send({ ticketId, message: 'Photo attached.', previous: 'Sorry! Can you send a photo?', note: 'Ship replacement from main warehouse', name: 'Maria', kind: 'email', length: 'short' });
  assert.equal(res.status, 200);
  assert.match(res.body.reply, /^Hi Maria,/);
  assert.doesNotMatch(res.body.reply, /CHECKS/);
  assert.deepEqual(res.body.checks, ['Issue: damaged bottle - answered', 'Confirm the address']);
  const prompt = ai.calls[0].prompt;
  for (const must of ['Free replacement for damaged items within 14 days.', 'Always offer a replacement before a refund.', 'Ship replacement from main warehouse',
    'My bottle arrived broken.', 'Sorry! Can you send a photo?', 'Photo attached.', 'Purenyx', '2-4 short sentences', 'Sign off as', 'Ana']) assert.ok(prompt.includes(must), `prompt should include: ${must}`);
  await close();
});

test('generate works without a ticket when the message is pasted in', async () => {
  const { agent, close } = await setup();
  const res = await agent.post('/api/reply-desk/generate').send({ storeId: 1, message: 'Do you ship to Canada?', kind: 'chat', length: 'normal' });
  assert.equal(res.status, 200);
  assert.equal((await agent.post('/api/reply-desk/generate').send({ storeId: 1, message: '  ', kind: 'email' })).status, 400);
  await close();
});

test('without an AI key the desk says so instead of failing', async () => {
  const ctx = await buildApp({ env: { ANTHROPIC_API_KEY: '' } });
  await ctx.pool.query("insert into stores (id, name) values (1,'Purenyx')");
  const agent = await loginAs(ctx.app, 'agent');
  const res = await agent.post('/api/reply-desk/generate').send({ storeId: 1, message: 'hi', kind: 'email' });
  assert.equal(res.status, 503);
  assert.deepEqual(res.body, { error: 'ai_not_configured' });
  await ctx.close();
});

test('saved rules: team adds and removes them; view-only cannot', async () => {
  const { agent, app, close } = await setup();
  const add = await agent.post('/api/reply-desk/rules').send({ storeId: null, text: '  Never promise delivery dates. ' });
  assert.equal(add.status, 201);
  const list = (await agent.get('/api/reply-desk/rules?storeId=1')).body.rules;
  assert.deepEqual(list.map((r) => [r.text, r.storeId]), [['Never promise delivery dates.', null]]);
  const obs = await loginAs(app, 'observer');
  assert.equal((await obs.post('/api/reply-desk/rules').send({ text: 'x' })).status, 403);
  assert.equal((await agent.delete(`/api/reply-desk/rules/${add.body.id}`)).status, 204);
  assert.equal((await agent.get('/api/reply-desk/rules?storeId=1')).body.rules.length, 0);
  await close();
});

test('past replies are saved and used as style examples', async () => {
  const { agent, ai, close } = await setup();
  assert.equal((await agent.post('/api/reply-desk/examples').send({ storeId: 1, customer: 'Where is my parcel?', reply: 'Hi! It is on the way, here is the tracking.' })).status, 201);
  assert.equal((await agent.get('/api/reply-desk/examples?storeId=1')).body.count, 1);
  await agent.post('/api/reply-desk/generate').send({ storeId: 1, message: 'Where is it?', kind: 'email' });
  assert.ok(ai.calls[0].prompt.includes('Hi! It is on the way, here is the tracking.'));
  await close();
});

test('admins add one store policy from the desk; agents cannot', async () => {
  const { app, agent, close } = await setup();
  assert.equal((await agent.post('/api/stores/1/policies/section').send({ section: 'Shipping', body: 'Ships in 2 days.' })).status, 403);
  const admin = await loginAs(app, 'admin');
  const r = await admin.post('/api/stores/1/policies/section').send({ section: ' Shipping ', body: 'Ships in 2 days.' });
  assert.equal(r.status, 201);
  const secs = (await admin.get('/api/stores/1/policies')).body.sections;
  assert.deepEqual(secs.map((s) => s.section), ['Returns', 'Shipping']);
  const again = await admin.post('/api/stores/1/policies/section').send({ section: 'shipping', body: 'Ships in 1 day.' });
  assert.equal(again.status, 200, 'same name updates the section');
  assert.equal((await admin.get('/api/stores/1/policies')).body.sections.find((s) => s.section === 'Shipping').body, 'Ships in 1 day.');
  await close();
});
