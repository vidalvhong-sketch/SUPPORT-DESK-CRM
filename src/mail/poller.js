import { ingestMessage } from './ingest.js';

export async function syncAllInboxes({ pool, mail }) {
  const { rows } = await pool.query('select * from inboxes order by id');
  const results = [];
  for (const inbox of rows) {
    try {
      const { messages, cursor } = await mail.fetch(inbox);
      let count = 0;
      for (const m of messages) {
        const r = await ingestMessage(pool, { clientId: inbox.client_id, storeId: inbox.store_id, ...m });
        if (!r.duplicate && r.ticketId) count++;
      }
      await pool.query('update inboxes set sync_cursor=$2, last_sync_at=now(), last_error=null where id=$1', [inbox.id, cursor]);
      results.push({ inboxId: inbox.id, ok: true, count });
    } catch (e) {
      await pool.query('update inboxes set last_error=$2, last_sync_at=now() where id=$1', [inbox.id, String(e.message || e).slice(0, 500)]);
      results.push({ inboxId: inbox.id, ok: false, error: String(e.message || e) });
    }
  }
  return results;
}

export function startPoller(deps, intervalMs = 60000) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await syncAllInboxes(deps); } catch (e) { console.error('poller', e); } finally { running = false; }
  };
  tick();
  return setInterval(tick, intervalMs);
}
