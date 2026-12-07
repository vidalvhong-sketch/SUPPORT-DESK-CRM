import pg from 'pg';

// Streams database change notifications (channel desk_events) to signed-in browsers over Server-Sent Events.
// One dedicated Postgres connection LISTENs while at least one browser is connected.
export function createEventHub({ pool, heartbeatMs = 25000 }) {
  const subs = new Set();
  let client = null;
  let starting = null;
  let beat = null;

  const send = (res, obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);

  function onNotify(msg) {
    let e;
    try { e = JSON.parse(msg.payload); } catch { return; }
    const { clientId, ...pub } = e;
    for (const s of subs) if (s.clientId === clientId) send(s.res, pub);
  }

  async function start() {
    if (client) return;
    if (starting) return starting;
    starting = (async () => {
      const c = new pg.Client({ connectionString: pool.options.connectionString, ssl: pool.options.ssl });
      c.on('notification', onNotify);
      c.on('error', () => { if (client === c) { client = null; c.end().catch(() => {}); if (subs.size) setTimeout(() => start().catch(() => {}), 2000); } });
      await c.connect();
      await c.query('listen desk_events');
      client = c;
      beat = setInterval(() => { for (const s of subs) s.res.write(': ping\n\n'); }, heartbeatMs);
      beat.unref?.();
    })();
    try { await starting; } finally { starting = null; }
  }

  async function stop() {
    clearInterval(beat); beat = null;
    const c = client; client = null;
    if (c) await c.end().catch(() => {});
  }

  return {
    async handle(req, res) {
      res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.flushHeaders();
      const sub = { res, clientId: req.user.client_id, userId: req.user.id };
      subs.add(sub);
      req.on('close', () => { subs.delete(sub); if (!subs.size) stop(); });
      try { await start(); } catch (e) { console.error('live events unavailable', e.message); }
      res.write('retry: 5000\n\n');
      send(res, { kind: 'ready' });
    },
    stop,
  };
}

// Sends one event to the browsers of a client (same channel the database triggers use).
export async function notify(pool, clientId, event) {
  await pool.query("select pg_notify('desk_events', $1)", [JSON.stringify({ clientId, ...event })]);
}
