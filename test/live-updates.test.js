import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { afterEach } from 'node:test';
import { buildApp, loginAs, TEST_DB } from './helpers.js';

const open = new Set();
afterEach(async () => { for (const s of open) await s.close(); open.clear(); });
import { ingestMessage } from '../src/mail/ingest.js';

// Opens /api/events on a real port and collects parsed events.
async function openStream(app, cookie) {
  const server = app.listen(0);
  const port = server.address().port;
  const ac = new AbortController();
  const res = await fetch(`http://127.0.0.1:${port}/api/events`, { headers: cookie ? { cookie } : {}, signal: ac.signal });
  const events = [];
  let buf = '';
  const pump = (async () => {
    if (!res.body) return;
    const reader = res.body.getReader();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += Buffer.from(value).toString();
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
          const data = chunk.split('\n').find((l) => l.startsWith('data: '));
          if (data) events.push(JSON.parse(data.slice(6)));
        }
      }
    } catch { /* aborted */ }
  })();
  const waitFor = async (pred, ms = 3000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { const e = events.find(pred); if (e) return e; await new Promise((r) => setTimeout(r, 25)); }
    return null;
  };
  let closed = false;
  const close = async () => { if (closed) return; closed = true; open.delete(stream); ac.abort(); await pump; server.closeAllConnections?.(); await new Promise((r) => server.close(r)); };
  const stream = { res, events, waitFor, close };
  open.add(stream);
  return stream;
}
const cookieOf = (agent) => agent.jar.getCookies({ domain: '127.0.0.1', path: '/', script: false, secure: false }).toValueString();

async function setup() {
  const ctx = await buildApp();
  await ctx.pool.query("insert into stores (id, name) values (1, 'Purenyx')");
  const agent = await loginAs(ctx.app, 'agent', 'ana@example.com', 'Ana');
  return { ...ctx, agent };
}

test('events need a signed-in user', async () => {
  const { app, close } = await setup();
  const s = await openStream(app, null);
  assert.equal(s.res.status, 401);
  await s.close();
  await close();
});

test('a new email pushes a ticket event and a customer-message event', async () => {
  const { app, pool, agent, close } = await setup();
  const s = await openStream(app, cookieOf(agent));
  assert.match(s.res.headers.get('content-type'), /^text\/event-stream/);
  assert.ok(await s.waitFor((e) => e.kind === 'ready'));
  const { ticketId } = await ingestMessage(pool, { clientId: 1, storeId: 1, direction: 'in', rfcMessageId: '<l1@x>', from: { email: 'maria@example.com', name: 'Maria' },
    to: 'support@purenyx.co', subject: 'Hello', text: 'Hi', date: new Date() });
  const t = await s.waitFor((e) => e.kind === 'ticket' && e.ticketId === ticketId);
  assert.equal(t.created, true);
  const m = await s.waitFor((e) => e.kind === 'message' && e.ticketId === ticketId);
  assert.equal(m.direction, 'in');
  assert.equal(m.clientId, undefined, 'internal ids are not sent to the browser');
  await s.close();
  await close();
});

test('assigning a ticket says who it was assigned to and from', async () => {
  const { app, pool, agent, close } = await setup();
  const { ticketId } = await ingestMessage(pool, { clientId: 1, storeId: 1, direction: 'in', rfcMessageId: '<l2@x>', from: { email: 'maria@example.com', name: 'Maria' },
    to: 'support@purenyx.co', subject: 'Hello', text: 'Hi', date: new Date() });
  const s = await openStream(app, cookieOf(agent));
  await s.waitFor((e) => e.kind === 'ready');
  await agent.patch(`/api/tickets/${ticketId}`).send({ assigneeId: agent.userId });
  const e = await s.waitFor((x) => x.kind === 'ticket' && x.ticketId === ticketId && x.assigneeId === agent.userId);
  assert.ok(e);
  assert.equal(e.prevAssigneeId, null);
  await s.close();
  await close();
});

test('internal notes push a note event', async () => {
  const { app, pool, agent, close } = await setup();
  const { ticketId } = await ingestMessage(pool, { clientId: 1, storeId: 1, direction: 'in', rfcMessageId: '<l3@x>', from: { email: 'maria@example.com', name: 'Maria' },
    to: 'support@purenyx.co', subject: 'Hello', text: 'Hi', date: new Date() });
  const s = await openStream(app, cookieOf(agent));
  await s.waitFor((e) => e.kind === 'ready');
  await agent.post(`/api/tickets/${ticketId}/notes`).send({ body: 'Checking with the warehouse' });
  const e = await s.waitFor((x) => x.kind === 'note' && x.ticketId === ticketId);
  assert.equal(e.authorId, agent.userId);
  await s.close();
  await close();
});

test('events for another client workspace are not delivered', async () => {
  const { app, agent, close } = await setup();
  const s = await openStream(app, cookieOf(agent));
  await s.waitFor((e) => e.kind === 'ready');
  const c = new pg.Client({ connectionString: TEST_DB });
  await c.connect();
  await c.query("select pg_notify('desk_events', $1)", [JSON.stringify({ kind: 'ticket', clientId: 2, ticketId: 777 })]);
  await c.query("select pg_notify('desk_events', $1)", [JSON.stringify({ kind: 'ticket', clientId: 1, ticketId: 778 })]);
  await c.end();
  assert.ok(await s.waitFor((e) => e.ticketId === 778));
  assert.equal(s.events.some((e) => e.ticketId === 777), false);
  await s.close();
  await close();
});
