import { ingestMessage } from './ingest.js';

export async function syncAllInboxes({ pool, mail }) {
  const { rows } = await pool.query("select * from inboxes where provider <> 'forward' order by id");
  const results = [];
  for (const inbox of rows) {
    try {
      const { messages, cursor } = await mail.fetch(inbox);
      let count = 0; let failed = 0;
      for (const m of messages) {
        try {
          const r = await ingestMessage(pool, { clientId: inbox.client_id, storeId: inbox.store_id, ...m });
          if (!r.duplicate && r.ticketId) count++;
        } catch (e) {
          failed++;
          await pool.query('insert into failed_messages (client_id, inbox_id, provider_message_id, rfc_message_id, error) values ($1,$2,$3,$4,$5)',
            [inbox.client_id, inbox.id, m?.providerMessageId || null, m?.rfcMessageId || null, String(e.message || e).slice(0, 500)]);
        }
      }
      const note = failed ? `${failed} ${failed === 1 ? 'message' : 'messages'} could not be imported (see failed messages)` : null;
      await pool.query('update inboxes set sync_cursor=$2, last_sync_at=now(), last_error=$3 where id=$1', [inbox.id, cursor, note]);
      results.push({ inboxId: inbox.id, ok: true, count, failed });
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
