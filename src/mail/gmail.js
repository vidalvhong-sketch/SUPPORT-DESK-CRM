import { parseRaw } from './parse.js';

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';

async function get(fetchImpl, token, url) {
  const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`gmail ${res.status}`);
  return res.json();
}

async function loadMessage(fetchImpl, token, id) {
  const g = await get(fetchImpl, token, `${API}/messages/${id}?format=raw`);
  if (!g) return null;
  const labels = g.labelIds || [];
  if (labels.includes('DRAFT') || labels.includes('SPAM') || labels.includes('TRASH')) return null;
  const p = await parseRaw(Buffer.from(g.raw, 'base64url'));
  return { ...p, direction: labels.includes('SENT') ? 'out' : 'in', providerThreadId: g.threadId, providerMessageId: g.id };
}

export async function fetchGmail(inbox, { getAccessToken, fetchImpl = fetch }) {
  const token = await getAccessToken(inbox);
  let ids = [];
  let cursor = inbox.sync_cursor;
  let hist = null;
  if (cursor) {
    let page = '';
    do {
      const url = `${API}/history?startHistoryId=${encodeURIComponent(cursor)}&historyTypes=messageAdded&maxResults=500${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`;
      const h = await get(fetchImpl, token, url);
      if (!h) { hist = null; ids = []; break; }
      hist = h;
      for (const rec of h.history || []) for (const a of rec.messagesAdded || []) {
        const l = a.message.labelIds || [];
        if (!l.includes('DRAFT') && !l.includes('SPAM')) ids.push(a.message.id);
      }
      page = h.nextPageToken || '';
    } while (page);
  }
  if (hist) {
    cursor = hist.historyId || cursor;
  } else {
    const q = encodeURIComponent('in:inbox newer_than:7d');
    let page = '';
    do {
      const list = await get(fetchImpl, token, `${API}/messages?q=${q}&maxResults=500${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`);
      ids.push(...(list?.messages || []).map((m) => m.id));
      page = list?.nextPageToken || '';
    } while (page);
    cursor = (await get(fetchImpl, token, `${API}/profile`))?.historyId || cursor;
  }
  const messages = [];
  for (const id of [...new Set(ids)]) {
    const m = await loadMessage(fetchImpl, token, id);
    if (m) messages.push(m);
  }
  return { messages, cursor: cursor ? String(cursor) : null };
}
