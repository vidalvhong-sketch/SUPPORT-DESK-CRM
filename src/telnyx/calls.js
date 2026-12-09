import express from 'express';
import { requireRole } from '../auth/middleware.js';
import { telnyxApi } from './client.js';
import { toE164, phoneEmail, phoneOf } from './phone.js';

const ONLINE = "u.work_status='online' and u.last_seen_at > now() - interval '90 seconds' and u.role in ('admin','agent') and u.telnyx_sip_username is not null";
const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
const dec = (s) => { try { return JSON.parse(Buffer.from(String(s || ''), 'base64').toString()); } catch { return null; } };
const mmss = (secs) => `${Math.floor(secs / 60)}:${String(Math.max(0, Math.round(secs % 60))).padStart(2, '0')}`;

// Incoming calls, step by step (Telnyx Call Control): answer → greeting → ring every Online agent's browser
// (first to answer is connected, the others stop) → nobody / no answer → voicemail saved on the ticket.
export function callHandlers({ pool, env, telnyxFetch }) {
  const api = () => telnyxApi({ apiKey: env.TELNYX_API_KEY, fetchImpl: telnyxFetch || fetch });
  const note = async (call, body, { direction = 'in', userId = null } = {}) => {
    const { rows } = await pool.query("insert into messages (client_id, ticket_id, direction, from_addr, body_text, sent_by, mode, channel) values ($1,$2,$3,$4,$5,$6,'received','call') returning id",
      [call.client_id, call.ticket_id, direction, call.from_number, body, userId]);
    await pool.query('update tickets set last_message_at=now(), updated_at=now() where id=$1', [call.ticket_id]);
    return rows[0].id;
  };
  const load = async (id) => (await pool.query('select c.*, s.name store_name from calls c left join stores s on s.id=c.store_id where c.id=$1', [id])).rows[0];
  const stopRinging = async (callId, exceptCcid = null) => {
    const { rows } = await pool.query("update call_legs set state='cancelled' where call_id=$1 and state='ringing' and ccid <> coalesce($2,'') returning ccid", [callId, exceptCcid]);
    for (const l of rows) { try { await api().command(l.ccid, 'hangup', {}); } catch (e) { console.error('hangup leg failed', e.message); } }
  };
  const voicemail = async (call) => {
    await pool.query("update calls set status='voicemail' where id=$1", [call.id]);
    await api().command(call.inbound_ccid, 'speak', { payload: `Sorry, no one from ${call.store_name || 'our team'} can take your call right now. Please leave a message after the tone, and we will get back to you.`, voice: 'female', language: 'en-US', client_state: enc({ k: 'in', call: call.id, step: 'vm' }) });
  };

  async function ringAgents(call) {
    const agents = (await pool.query(`select u.id, u.telnyx_sip_username from users u where u.client_id=$1 and ${ONLINE}`, [call.client_id])).rows;
    if (!agents.length) return voicemail(call);
    await pool.query("update calls set status='ringing' where id=$1", [call.id]);
    for (const a of agents) {
      try {
        const out = await api().call('POST', '/v2/calls', {
          connection_id: env.TELNYX_CONNECTION_ID, to: `sip:${a.telnyx_sip_username}@sip.telnyx.com`, from: call.from_number, link_to: call.inbound_ccid,
          bridge_on_answer: true, prevent_double_bridge: true, timeout_secs: 25, custom_headers: [{ name: 'X-Desk-Ticket', value: String(call.ticket_id) }],
          client_state: enc({ k: 'agent', call: call.id, user: a.id }),
        });
        const ccid = out?.data?.call_control_id;
        if (ccid) await pool.query('insert into call_legs (client_id, call_id, ccid, user_id) values ($1,$2,$3,$4) on conflict do nothing', [call.client_id, call.id, ccid, a.id]);
      } catch (e) { console.error('ring agent failed', a.id, e.message); }
    }
    const { rows } = await pool.query("select count(*)::int n from call_legs where call_id=$1 and state='ringing'", [call.id]);
    if (!rows[0].n) return voicemail(call);
  }

  return {
    'call.initiated': async (p) => {
      if (dec(p.client_state)?.k || p.direction !== 'incoming') return; // our own outgoing legs to agents
      const to = toE164(p.to);
      const store = to ? (await pool.query('select * from stores where phone_number=$1', [to])).rows[0] : null;
      if (!store) return;
      const from = toE164(p.from) || String(p.from || 'unknown');
      const cust = await pool.query(`insert into customers (client_id, email, name) values ($1,$2,'') on conflict (client_id, lower(email)) do update set email=customers.email returning id`, [store.client_id, phoneEmail(from)]);
      const t = await pool.query("insert into tickets (client_id, store_id, customer_id, channel, subject) values ($1,$2,$3,'call',$4) returning id", [store.client_id, store.id, cust.rows[0].id, `Call from ${from}`]);
      const c = await pool.query('insert into calls (client_id, ticket_id, store_id, inbound_ccid, from_number) values ($1,$2,$3,$4,$5) on conflict (inbound_ccid) do nothing returning *', [store.client_id, t.rows[0].id, store.id, p.call_control_id, from]);
      if (!c.rows[0]) return; // Telnyx retry
      await note({ ...c.rows[0] }, `📞 Incoming call from ${from}`);
      await api().command(p.call_control_id, 'answer', { client_state: enc({ k: 'in', call: c.rows[0].id, step: 'answer' }) });
    },
    'call.answered': async (p) => {
      const st = dec(p.client_state);
      if (st?.k !== 'in') return;
      const call = await load(st.call);
      if (!call) return;
      await api().command(call.inbound_ccid, 'speak', { payload: `Thanks for calling ${call.store_name || 'us'}. Please hold while we connect you.`, voice: 'female', language: 'en-US', client_state: enc({ k: 'in', call: call.id, step: 'greet' }) });
    },
    'call.speak.ended': async (p) => {
      const st = dec(p.client_state);
      if (st?.k !== 'in') return;
      const call = await load(st.call);
      if (!call || call.ended_at) return;
      if (st.step === 'greet') return ringAgents(call);
      if (st.step === 'vm') await api().command(call.inbound_ccid, 'record_start', { format: 'mp3', channels: 'single', play_beep: true, max_length: 120, client_state: enc({ k: 'in', call: call.id, step: 'rec' }) });
    },
    'call.bridged': async (p) => {
      const st = dec(p.client_state);
      if (st?.k !== 'agent') return;
      const { rows } = await pool.query("update calls set status='answered', answered_by=$2, answered_at=now() where id=$1 and status in ('new','ringing') returning *", [st.call, st.user]);
      if (!rows[0]) return;
      await pool.query("update call_legs set state='bridged' where ccid=$1", [p.call_control_id]);
      await stopRinging(st.call, p.call_control_id);
      const u = (await pool.query('select name from users where id=$1', [st.user])).rows[0];
      await pool.query('update tickets set assignee_id=$2 where id=$1 and assignee_id is null', [rows[0].ticket_id, st.user]);
      await note(rows[0], `✅ Answered by ${u?.name || 'an agent'}`, { direction: 'out', userId: st.user });
    },
    'call.hangup': async (p) => {
      const st = dec(p.client_state);
      if (st?.k === 'agent') {
        await pool.query("update call_legs set state='ended' where ccid=$1", [p.call_control_id]);
        const call = await load(st.call);
        if (!call || call.ended_at) return;
        if (call.status === 'ringing') {
          const { rows } = await pool.query("select count(*)::int n from call_legs where call_id=$1 and state='ringing'", [call.id]);
          if (!rows[0].n) await voicemail(call); // every agent's ring ended without an answer
        }
        return;
      }
      if (st?.k !== 'in') return;
      const { rows } = await pool.query('update calls set ended_at=now() where id=$1 and ended_at is null returning *', [st.call]);
      const call = rows[0];
      if (!call) return;
      if (['new', 'ringing'].includes(call.status)) {
        await stopRinging(call.id);
        await pool.query("update calls set status='missed' where id=$1", [call.id]);
        await note(call, `📵 Missed call from ${call.from_number}: the caller hung up before anyone answered.`);
        await pool.query("update tickets set status='open', closed_at=null where id=$1", [call.ticket_id]);
      } else if (call.status === 'answered') {
        await pool.query("update calls set status='ended' where id=$1", [call.id]);
        const secs = (Date.now() - new Date(call.answered_at).getTime()) / 1000;
        await note(call, `☎️ Call ended · ${mmss(secs)}`, { direction: 'out', userId: call.answered_by });
      }
    },
    'call.recording.saved': async (p) => {
      const st = dec(p.client_state);
      if (st?.k !== 'in') return;
      const call = await load(st.call);
      if (!call) return;
      const url = p.recording_urls?.mp3 || p.public_recording_urls?.mp3;
      const secs = p.recording_started_at && p.recording_ended_at ? (new Date(p.recording_ended_at) - new Date(p.recording_started_at)) / 1000 : 0;
      const msgId = await note(call, `🎙 Voicemail from ${call.from_number}${secs ? ` (${mmss(secs)})` : ''}`);
      if (url) {
        try {
          const data = await api().download(url);
          await pool.query("insert into attachments (client_id, message_id, filename, content_type, size, data) values ($1,$2,$3,'audio/mpeg',$4,$5)", [call.client_id, msgId, `voicemail-${call.id}.mp3`, data.length, data]);
        } catch (e) { console.error('voicemail download failed', e.message); await pool.query("update messages set body_text=body_text || E'\\n(The recording could not be downloaded.)' where id=$1", [msgId]); }
      }
      await pool.query("update tickets set status='open', closed_at=null where id=$1", [call.ticket_id]);
    },
  };
}

// The browser phone: each agent gets their own Telnyx login (made once), and a short-lived token each time the desk opens.
export function phoneRoutes({ pool, env, telnyxFetch }) {
  const r = express.Router();
  r.get('/phone/token', requireRole('admin', 'agent'), async (req, res) => {
    if (!env.TELNYX_API_KEY || !env.TELNYX_CREDENTIAL_CONNECTION_ID) return res.status(409).json({ error: 'phone_not_set_up' });
    const api = telnyxApi({ apiKey: env.TELNYX_API_KEY, fetchImpl: telnyxFetch || fetch });
    try {
      let u = (await pool.query('select id, telnyx_credential_id, telnyx_sip_username from users where id=$1', [req.user.id])).rows[0];
      if (!u.telnyx_credential_id) {
        const out = await api.call('POST', '/v2/telephony_credentials', { connection_id: env.TELNYX_CREDENTIAL_CONNECTION_ID, name: `desk-user-${u.id}`, tag: 'support-desk' });
        u = (await pool.query('update users set telnyx_credential_id=$2, telnyx_sip_username=$3 where id=$1 returning id, telnyx_credential_id, telnyx_sip_username', [u.id, out.data.id, out.data.sip_username])).rows[0];
      }
      const token = await api.call('POST', `/v2/telephony_credentials/${encodeURIComponent(u.telnyx_credential_id)}/token`, null, { text: true });
      res.json({ token });
    } catch (e) {
      console.error('phone token failed', e.message);
      res.status(502).json({ error: 'phone_failed' });
    }
  });
  // A call an agent made from a ticket is written on the ticket when it ends.
  r.post('/tickets/:id/call-log', requireRole('admin', 'agent'), async (req, res) => {
    const t = (await pool.query('select t.id, t.client_id, c.email, s.phone_number from tickets t join customers c on c.id=t.customer_id left join stores s on s.id=t.store_id where t.id=$1 and t.client_id=$2', [Number(req.params.id), req.user.client_id])).rows[0];
    if (!t) return res.status(404).json({ error: 'not_found' });
    const to = phoneOf(t.email);
    if (!env.TELNYX_API_KEY || !env.TELNYX_CREDENTIAL_CONNECTION_ID || !t.phone_number || !to) return res.status(409).json({ error: 'phone_not_set_up' });
    const secs = Math.max(0, Math.min(86400, Number(req.body?.seconds) || 0));
    const body = `📞 ${req.user.name || 'An agent'} called ${to} · ${req.body?.answered && secs ? mmss(secs) : 'no answer'}`;
    await pool.query("insert into messages (client_id, ticket_id, direction, from_addr, body_text, sent_by, mode, channel) values ($1,$2,'out',$3,$4,$5,'received','call')", [t.client_id, t.id, t.phone_number, body, req.user.id]);
    await pool.query('update tickets set last_message_at=now(), updated_at=now() where id=$1', [t.id]);
    res.status(201).json({ ok: true });
  });
  return r;
}
