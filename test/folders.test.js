import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp, loginAs } from './helpers.js';
import { ingestMessage } from '../src/mail/ingest.js';

async function setup() {
  const ctx = await buildApp();
  await ctx.pool.query("insert into stores (id, name) values (1,'Purenyx')");
  const ids = [];
  for (const [i, who] of ['ana', 'ben', 'cy'].entries()) {
    const r = await ingestMessage(ctx.pool, { clientId: 1, storeId: 1, direction: 'in', providerThreadId: 't' + i, providerMessageId: 'm' + i, rfcMessageId: `<${i}@x>`,
      from: { email: `${who}@example.com`, name: who }, to: 'support@purenyx.co', subject: 'Hello ' + who, text: 'hi', date: new Date(Date.UTC(2026, 11, 1, i)) });
    ids.push(r.ticketId);
  }
  const admin = await loginAs(ctx.app, 'admin');
  const agent = await loginAs(ctx.app, 'agent');
  return { ...ctx, ids, admin, agent };
}
const folderId = async (agent, name) => (await agent.get('/api/folders')).body.folders.find((f) => f.name === name).id;

test('starts with Escalation, Urgent and Spam folders; Spam hides its tickets from the inbox', async () => {
  const { agent, close } = await setup();
  const res = await agent.get('/api/folders');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.folders.map((f) => [f.name, f.hideFromInbox]), [['Escalation', false], ['Urgent', false], ['Spam', true]]);
  assert.match(res.body.folders[0].color, /^#[0-9A-F]{6}$/);
  await close();
});

test('an agent moves a ticket into a folder and out again; the folder view and counts follow', async () => {
  const { agent, ids, close } = await setup();
  const esc = await folderId(agent, 'Escalation');
  const moved = await agent.patch(`/api/tickets/${ids[0]}`).send({ folderId: esc });
  assert.equal(moved.status, 200);
  assert.deepEqual(moved.body.folder, { id: esc, name: 'Escalation', color: moved.body.folder.color });
  const inFolder = await agent.get(`/api/tickets?folder=${esc}`);
  assert.deepEqual(inFolder.body.tickets.map((t) => t.id), [ids[0]]);
  const open = await agent.get('/api/tickets?view=open');
  assert.equal(open.body.tickets.length, 3, 'escalated tickets still show in Open');
  const counts = (await agent.get('/api/tickets/counts')).body;
  assert.equal(counts.folders[esc], 1);
  await agent.patch(`/api/tickets/${ids[0]}`).send({ folderId: null });
  assert.equal((await agent.get(`/api/tickets?folder=${esc}`)).body.tickets.length, 0);
  await close();
});

test('spam tickets leave Open, Unassigned and All, and show only in the Spam folder', async () => {
  const { agent, ids, close } = await setup();
  const spam = await folderId(agent, 'Spam');
  await agent.patch(`/api/tickets/${ids[1]}`).send({ folderId: spam });
  for (const view of ['open', 'unassigned', 'all']) {
    const r = await agent.get(`/api/tickets?view=${view}`);
    assert.ok(!r.body.tickets.some((t) => t.id === ids[1]), `${view} must not show spam`);
  }
  const counts = (await agent.get('/api/tickets/counts')).body;
  assert.equal(counts.open, 2);
  assert.equal(counts.folders[spam], 1);
  assert.deepEqual((await agent.get(`/api/tickets?folder=${spam}`)).body.tickets.map((t) => t.id), [ids[1]]);
  await close();
});

test('moving to a folder that does not exist is rejected', async () => {
  const { agent, ids, close } = await setup();
  const r = await agent.patch(`/api/tickets/${ids[0]}`).send({ folderId: 9999 });
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { error: 'invalid', field: 'folderId' });
  await close();
});

test('admins add, rename, recolour and delete folders; deleting puts tickets back in the inbox', async () => {
  const { admin, agent, ids, close } = await setup();
  const add = await admin.post('/api/folders').send({ name: '  Wholesale ', color: '#1d4ed8', hideFromInbox: false });
  assert.equal(add.status, 201);
  assert.equal(add.body.name, 'Wholesale');
  assert.equal(add.body.color, '#1D4ED8');
  assert.equal((await admin.post('/api/folders').send({ name: 'wholesale', color: '#000000' })).status, 409);
  assert.equal((await admin.post('/api/folders').send({ name: '', color: '#000000' })).status, 400);
  const ren = await admin.patch(`/api/folders/${add.body.id}`).send({ name: 'B2B', color: '#0E9384' });
  assert.equal(ren.body.name, 'B2B');
  const spam = await folderId(agent, 'Spam');
  await agent.patch(`/api/tickets/${ids[2]}`).send({ folderId: spam });
  assert.equal((await admin.delete(`/api/folders/${spam}`)).status, 204);
  const t = (await agent.get(`/api/tickets/${ids[2]}`)).body.ticket;
  assert.equal(t.folder, null);
  assert.equal((await agent.get('/api/tickets?view=open')).body.tickets.length, 3);
  await close();
});

test('only admins manage folders', async () => {
  const { agent, close } = await setup();
  assert.equal((await agent.post('/api/folders').send({ name: 'X', color: '#000000' })).status, 403);
  await close();
});
