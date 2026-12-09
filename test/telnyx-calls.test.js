import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import { buildApp, loginAs } from './helpers.js';

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const PUB = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
const unb64 = (s) => JSON.parse(Buffer.from(s, 'base64').toString());

function hook(app, type, payload) {
  const raw = JSON.stringify({ data: { event_type: type, id: crypto.randomUUID(), payload } });
  const at = Math.floor(Date.now() / 1000);
  const sig = crypto.sign(null, Buffer.from(`${at}|${raw}`), privateKey).toString('base64');
  return request(app).post('/telnyx/webhook').set('Content-Type', 'application/json').set('telnyx-timestamp', String(at)).set('telnyx-signature-ed25519', sig).send(raw);
}

async function setup() {
  const cmds = []; let legs = 0;
  const telnyxFetch = async (url, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : null;
    cmds.push({ method: opts.method || 'GET', url, body });
    const ok = (data, status = 200) => ({ ok: true, status, json: async () => data, text: async () => (typeof data === 'string' ? data : JSON.stringify(data)), arrayBuffer: async () => new TextEncoder().encode('ID3fake-mp3').buffer, headers: { get: () => 'audio/mpeg' } });
    if (url.endsWith('/v2/telephony_credentials')) return ok({ data: { id: 'cred-' + cmds.length, sip_username: 'gencred' + cmds.length } }, 201);
    if (/\/v2\/telephony_credentials\/[^/]+\/token$/.test(url)) return ok('jwt.token.value', 201);
    if (url.endsWith('/v2/calls')) { legs += 1; return ok({ data: { call_control_id: 'agentleg-' + legs } }); }
    return ok({ data: { result: 'ok' } });
  };
  const ctx = await buildApp({ env: { TELNYX_PUBLIC_KEY: PUB, TELNYX_API_KEY: 'KEYtest', TELNYX_CONNECTION_ID: 'cc-app-1', TELNYX_CREDENTIAL_CONNECTION_ID: 'cred-conn-1' }, telnyxFetch });
  await ctx.pool.query("insert into stores (id, name, phone_number) values (1,'Purenyx','+13125550100')");
  const ana = await loginAs(ctx.app, 'agent', 'ana@example.com', 'Ana');
  const ben = await loginAs(ctx.app, 'agent', 'ben@example.com', 'Ben');
  return { ...ctx, cmds, ana, ben };
}
const actions = (cmds, ccid) => cmds.filter((c) => c.url.includes(`/v2/calls/${ccid}/actions/`)).map((c) => c.url.split('/actions/')[1]);
const incoming = (app) => hook(app, 'call.initiated', { call_control_id: 'in-1', call_leg_id: 'leg-in-1', call_session_id: 's1', from: '+17735550002', to: '+13125550100', direction: 'incoming', state: 'parked' });

test('each agent gets a phone login for the browser (made once, reused)', async () => {
  const { ana, cmds, close } = await setup();
  const a = await ana.get('/api/phone/token');
  assert.equal(a.status, 200);
  assert.equal(a.body.token, 'jwt.token.value');
  const created = cmds.filter((c) => c.url.endsWith('/v2/telephony_credentials'));
  assert.equal(created.length, 1);
  assert.equal(created[0].body.connection_id, 'cred-conn-1');
  await ana.get('/api/phone/token');
  assert.equal(cmds.filter((c) => c.url.endsWith('/v2/telephony_credentials')).length, 1, 'reused');
  await close();
});

test('an incoming call opens a Call ticket, is answered with a greeting, then rings every Online agent', async () => {
  const { app, ana, ben, cmds, pool, close } = await setup();
  await ana.get('/api/phone/token'); await ben.get('/api/phone/token');
  await ana.put('/api/me/status').send({ status: 'online' });
  await ben.put('/api/me/status').send({ status: 'break' });
  assert.equal((await incoming(app)).status, 200);
  const t = (await ana.get('/api/tickets?view=all')).body.tickets;
  assert.equal(t.length, 1);
  assert.equal(t[0].channel, 'call');
  assert.equal(t[0].customer.email, '+17735550002@phone.local');
  assert.deepEqual(actions(cmds, 'in-1'), ['answer']);
  const answerState = unb64(cmds.find((c) => c.url.endsWith('/in-1/actions/answer')).body.client_state);
  await hook(app, 'call.answered', { call_control_id: 'in-1', client_state: b64(answerState) });
  assert.deepEqual(actions(cmds, 'in-1'), ['answer', 'speak']);
  assert.match(cmds.find((c) => c.url.endsWith('/in-1/actions/speak')).body.payload, /Purenyx/);
  await hook(app, 'call.speak.ended', { call_control_id: 'in-1', client_state: cmds.find((c) => c.url.endsWith('/in-1/actions/speak')).body.client_state });
  const dials = cmds.filter((c) => c.url.endsWith('/v2/calls'));
  assert.equal(dials.length, 1, 'only Ana is Online');
  const ana2 = (await pool.query("select telnyx_sip_username from users where email='ana@example.com'")).rows[0].telnyx_sip_username;
  assert.equal(dials[0].body.to, `sip:${ana2}@sip.telnyx.com`);
  assert.equal(dials[0].body.connection_id, 'cc-app-1');
  assert.equal(dials[0].body.link_to, 'in-1');
  assert.equal(dials[0].body.bridge_on_answer, true);
  assert.equal(dials[0].body.prevent_double_bridge, true);
  assert.equal(dials[0].body.from, '+17735550002', 'agents see the caller’s number');
  assert.deepEqual(dials[0].body.custom_headers, [{ name: 'X-Desk-Ticket', value: String(t[0].id) }]);
  await close();
});

test('first agent to answer gets the call: other rings stop, the ticket is assigned and noted', async () => {
  const { app, ana, ben, cmds, close } = await setup();
  for (const a of [ana, ben]) { await a.get('/api/phone/token'); await a.put('/api/me/status').send({ status: 'online' }); }
  await incoming(app);
  const st = cmds.find((c) => c.url.endsWith('/in-1/actions/answer')).body.client_state;
  await hook(app, 'call.answered', { call_control_id: 'in-1', client_state: st });
  await hook(app, 'call.speak.ended', { call_control_id: 'in-1', client_state: cmds.find((c) => c.url.endsWith('/in-1/actions/speak')).body.client_state });
  const dials = cmds.filter((c) => c.url.endsWith('/v2/calls'));
  assert.equal(dials.length, 2);
  const winner = dials[1];
  await hook(app, 'call.bridged', { call_control_id: 'agentleg-2', client_state: winner.body.client_state });
  assert.deepEqual(actions(cmds, 'agentleg-1'), ['hangup'], 'the other agent stops ringing');
  const id = (await ana.get('/api/tickets?view=all')).body.tickets[0].id;
  const t = (await ana.get(`/api/tickets/${id}`)).body;
  const winnerUser = unb64(winner.body.client_state).user;
  assert.equal(t.ticket.assignee.id, winnerUser);
  assert.match(t.messages.map((m) => m.body).join('\n'), /Answered by/);
  await close();
});

test('nobody Online: the caller is asked to leave a voicemail, which is saved on the ticket as audio', async () => {
  const { app, ana, cmds, pool, close } = await setup();
  await incoming(app);
  await hook(app, 'call.answered', { call_control_id: 'in-1', client_state: cmds.find((c) => c.url.endsWith('/in-1/actions/answer')).body.client_state });
  const greet = cmds.find((c) => c.url.endsWith('/in-1/actions/speak'));
  await hook(app, 'call.speak.ended', { call_control_id: 'in-1', client_state: greet.body.client_state });
  assert.equal(cmds.filter((c) => c.url.endsWith('/v2/calls')).length, 0);
  const vm = cmds.filter((c) => c.url.endsWith('/in-1/actions/speak'))[1];
  assert.match(vm.body.payload, /leave a message/i);
  await hook(app, 'call.speak.ended', { call_control_id: 'in-1', client_state: vm.body.client_state });
  const rec = cmds.find((c) => c.url.endsWith('/in-1/actions/record_start'));
  assert.equal(rec.body.format, 'mp3');
  assert.equal(rec.body.play_beep, true);
  await hook(app, 'call.recording.saved', { call_control_id: 'in-1', client_state: rec.body.client_state, recording_urls: { mp3: 'https://s3.telnyx.example/rec.mp3?sig=1' }, recording_started_at: '2026-12-09T10:00:00Z', recording_ended_at: '2026-12-09T10:00:42Z' });
  await hook(app, 'call.hangup', { call_control_id: 'in-1', client_state: rec.body.client_state, hangup_cause: 'normal_clearing' });
  const id = (await ana.get('/api/tickets?view=all')).body.tickets[0].id;
  const t = (await ana.get(`/api/tickets/${id}`)).body;
  const vmMsg = t.messages.find((m) => /Voicemail/.test(m.body));
  assert.ok(vmMsg, 'voicemail message');
  assert.match(vmMsg.body, /0:42/);
  assert.equal(vmMsg.attachments[0].contentType, 'audio/mpeg');
  assert.equal(t.ticket.status, 'open');
  const a = (await pool.query('select data from attachments')).rows[0];
  assert.match(a.data.toString(), /ID3fake-mp3/, 'the recording is kept, not just its expiring link');
  await close();
});

test('agents ring but nobody answers: voicemail after the rings end', async () => {
  const { app, ana, cmds, close } = await setup();
  await ana.get('/api/phone/token'); await ana.put('/api/me/status').send({ status: 'online' });
  await incoming(app);
  await hook(app, 'call.answered', { call_control_id: 'in-1', client_state: cmds.find((c) => c.url.endsWith('/in-1/actions/answer')).body.client_state });
  await hook(app, 'call.speak.ended', { call_control_id: 'in-1', client_state: cmds.find((c) => c.url.endsWith('/in-1/actions/speak')).body.client_state });
  const dial = cmds.find((c) => c.url.endsWith('/v2/calls'));
  await hook(app, 'call.hangup', { call_control_id: 'agentleg-1', client_state: dial.body.client_state, hangup_cause: 'timeout' });
  const speaks = cmds.filter((c) => c.url.endsWith('/in-1/actions/speak'));
  assert.equal(speaks.length, 2);
  assert.match(speaks[1].body.payload, /leave a message/i);
  await close();
});

test('a caller who hangs up before anyone answers leaves a missed call on the ticket and stops the rings', async () => {
  const { app, ana, cmds, close } = await setup();
  await ana.get('/api/phone/token'); await ana.put('/api/me/status').send({ status: 'online' });
  await incoming(app);
  const st = cmds.find((c) => c.url.endsWith('/in-1/actions/answer')).body.client_state;
  await hook(app, 'call.answered', { call_control_id: 'in-1', client_state: st });
  await hook(app, 'call.speak.ended', { call_control_id: 'in-1', client_state: cmds.find((c) => c.url.endsWith('/in-1/actions/speak')).body.client_state });
  await hook(app, 'call.hangup', { call_control_id: 'in-1', client_state: st, hangup_cause: 'normal_clearing' });
  assert.deepEqual(actions(cmds, 'agentleg-1'), ['hangup']);
  const id = (await ana.get('/api/tickets?view=all')).body.tickets[0].id;
  const t = (await ana.get(`/api/tickets/${id}`)).body;
  assert.match(t.messages.map((m) => m.body).join('\n'), /Missed call/);
  await close();
});

test('calls to numbers no store has, and the agent legs’ own call.initiated, are ignored', async () => {
  const { app, ana, cmds, close } = await setup();
  await hook(app, 'call.initiated', { call_control_id: 'x', from: '+1', to: '+19999999999', direction: 'incoming' });
  await hook(app, 'call.initiated', { call_control_id: 'agentleg-9', from: '+1', to: 'sip:gencred@sip.telnyx.com', direction: 'outgoing', client_state: b64({ k: 'agent', call: 1, user: 1 }) });
  assert.equal(cmds.length, 0);
  assert.equal((await ana.get('/api/tickets?view=all')).body.tickets.length, 0);
  await close();
});

test('the phone is off until Telnyx is set up', async () => {
  const ctx = await buildApp({ env: { TELNYX_API_KEY: '' } });
  const a = await loginAs(ctx.app, 'agent');
  assert.deepEqual((await a.get('/api/phone/token')).body, { error: 'phone_not_set_up' });
  const obs = await loginAs(ctx.app, 'observer');
  assert.equal((await obs.get('/api/phone/token')).status, 403);
  await ctx.close();
});

test('a ticket with a phone customer offers "Call customer" from the store number, and the finished call is noted', async () => {
  const { app, ana, close } = await setup();
  await incoming(app);
  const id = (await ana.get('/api/tickets?view=all')).body.tickets[0].id;
  const t = (await ana.get(`/api/tickets/${id}`)).body.ticket;
  assert.deepEqual(t.call, { to: '+17735550002', from: '+13125550100' });
  const r = await ana.post(`/api/tickets/${id}/call-log`).send({ seconds: 83, answered: true });
  assert.equal(r.status, 201);
  const r2 = await ana.post(`/api/tickets/${id}/call-log`).send({ seconds: 0, answered: false });
  assert.equal(r2.status, 201);
  const msgs = (await ana.get(`/api/tickets/${id}`)).body.messages.map((m) => m.body).join('\n');
  assert.match(msgs, /Ana called \+17735550002 · 1:23/);
  assert.match(msgs, /Ana called \+17735550002 · no answer/);
  await close();
});

test('no "Call customer" for email customers or when the phone is off', async () => {
  const ctx = await buildApp({ env: { TELNYX_API_KEY: '' } });
  const a = await loginAs(ctx.app, 'agent');
  await ctx.pool.query("insert into stores (id, name, phone_number) values (1,'S','+13125550100')");
  const c = await ctx.pool.query("insert into customers (email, name) values ('+17735550002@phone.local','') returning id");
  const tk = await ctx.pool.query("insert into tickets (store_id, customer_id, channel, subject) values (1,$1,'call','x') returning id", [c.rows[0].id]);
  assert.equal((await a.get(`/api/tickets/${tk.rows[0].id}`)).body.ticket.call, null);
  assert.equal((await a.post(`/api/tickets/${tk.rows[0].id}/call-log`).send({ seconds: 5, answered: true })).status, 409);
  await ctx.close();
});
