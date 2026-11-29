import { ImapFlow } from 'imapflow';
import { parseRaw } from './parse.js';
import { decrypt } from '../lib/crypto.js';

export function realConnect(cfg) {
  return new ImapFlow({ host: cfg.imap_host, port: cfg.imap_port || 993, secure: true, auth: { user: cfg.username, pass: cfg.password ?? decrypt(cfg.password_enc) }, logger: false });
}

export async function testImap(cfg, connect = realConnect) {
  const client = connect(cfg);
  await client.connect();
  await client.logout();
}

export async function fetchImap(inbox, { connect = realConnect } = {}) {
  const client = connect(inbox);
  await client.connect();
  const lock = await client.getMailboxLock('INBOX');
  const uv = String(client.mailbox?.uidValidity ?? '0');
  const [cuv, cuid] = String(inbox.sync_cursor || '').split(':');
  const after = cuid && cuv === uv ? Number(cuid) : null;
  const addr = String(inbox.address || '').toLowerCase();
  const messages = [];
  let max = after || 0;
  try {
    const query = after ? { uid: `${after + 1}:*` } : { since: new Date(Date.now() - 7 * 86400000) };
    const uids = (await client.search(query, { uid: true })) || [];
    const wanted = uids.filter((u) => !after || u > after);
    if (wanted.length) {
      for await (const msg of client.fetch(wanted, { source: true, uid: true }, { uid: true })) {
        const p = await parseRaw(msg.source);
        const out = p.from.email.toLowerCase() === String(inbox.address || '').toLowerCase();
        messages.push({ ...p, direction: out ? 'out' : 'in', providerMessageId: `imap:${addr}:${uv}:${msg.uid}` });
        if (msg.uid > max) max = msg.uid;
      }
    }
  } finally { lock.release(); await client.logout(); }
  return { messages, cursor: max ? `${uv}:${max}` : (after ? inbox.sync_cursor : null) };
}
