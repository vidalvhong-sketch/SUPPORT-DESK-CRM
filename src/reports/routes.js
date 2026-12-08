import express from 'express';
import { requireRole } from '../auth/middleware.js';
import { reportWorkbook } from './workbook.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const tzCache = new Map();
const mins = (v) => (v === null || v === undefined ? null : Math.round(Number(v)));

// Team performance for a date range: volume, speed, per agent/store/channel, QA and CSAT.
// Admins and observers only. Ranges are whole days in the viewer's time zone.
export function reportsRoutes({ pool }) {
  const r = express.Router();

  async function validTz(tz) {
    if (tzCache.has(tz)) return tzCache.get(tz);
    const ok = (await pool.query('select 1 from pg_timezone_names where name=$1', [tz])).rowCount > 0;
    tzCache.set(tz, ok);
    return ok;
  }

  const bad = (field) => Object.assign(new Error('invalid'), { status: 400, field });

  // Dates are whole days in the viewer's time zone; returns the exact start/end instants.
  async function rangeOf(query) {
    const { from, to } = query;
    const tz = String(query.tz || 'UTC');
    if (!DAY.test(from || '') || !DAY.test(to || '') || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) throw bad('dates');
    const span = (Date.parse(to) - Date.parse(from)) / 86400000;
    if (span < 0 || span > 366) throw bad('dates');
    if (tz.length > 64 || !(await validTz(tz))) throw bad('tz');
    const storeId = query.storeId ? Number(query.storeId) : null;
    if (query.storeId && !Number.isInteger(storeId)) throw bad('storeId');
    const bounds = (await pool.query("select ($1::date)::timestamp at time zone $3 as s, ($2::date + 1)::timestamp at time zone $3 as e", [from, to, tz])).rows[0];
    return { from, to, tz, storeId, bounds };
  }

  async function computeReport(user, query) {
    const { from, to, tz, storeId, bounds } = await rangeOf(query);
    // $1 client, $2 store or null, $3 range start, $4 range end (exclusive), $5 tz
    const P = [user.client_id, storeId, bounds.s, bounds.e, tz];
    const scope = 't.client_id=$1 and ($2::int is null or t.store_id=$2)';
    const q = async (sql, params = P.slice(0, 4)) => (await pool.query(sql, params)).rows;

    // First response per ticket created in range: first customer message -> first agent message after it.
    const FRT = `with created as (select t.* from tickets t where ${scope} and t.created_at >= $3 and t.created_at < $4),
      firsts as (select c.id, c.store_id, c.channel,
        (select min(m.created_at) from messages m where m.ticket_id=c.id and m.direction='in') first_in from created c),
      resp as (select f.*, o.created_at first_out, o.sent_by responder from firsts f
        left join lateral (select m.created_at, m.sent_by from messages m where m.ticket_id=f.id and m.direction='out' and m.kind='message' and f.first_in is not null and m.created_at >= f.first_in
          order by m.created_at, m.id limit 1) o on true)`;

    const [sum] = await q(`${FRT} select
        (select count(*) from created)::int created,
        (select count(*) from tickets t where ${scope} and t.closed_at >= $3 and t.closed_at < $4)::int closed,
        (select count(*) from messages m join tickets t on t.id=m.ticket_id where ${scope} and m.direction='out' and m.kind='message' and m.created_at >= $3 and m.created_at < $4)::int replies,
        (select count(*) from tickets t where ${scope} and t.status <> 'closed')::int open_now,
        (select percentile_cont(0.5) within group (order by extract(epoch from first_out - first_in) / 60) from resp where first_out is not null) frt,
        (select percentile_cont(0.5) within group (order by extract(epoch from t.closed_at - t.created_at) / 60) from tickets t where ${scope} and t.closed_at >= $3 and t.closed_at < $4) resolution`);

    const agents = await q(`${FRT} select u.id, coalesce(nullif(u.name, ''), u.email) as name,
        (select count(*) from messages m join tickets t on t.id=m.ticket_id where ${scope} and m.sent_by=u.id and m.direction='out' and m.kind='message' and m.created_at >= $3 and m.created_at < $4)::int replies,
        (select count(*) from tickets t where ${scope} and t.assignee_id=u.id and t.closed_at >= $3 and t.closed_at < $4)::int closed,
        (select percentile_cont(0.5) within group (order by extract(epoch from first_out - first_in) / 60) from resp where responder=u.id) frt,
        (select count(*) from policy_checks p join tickets t on t.id=p.ticket_id where ${scope} and p.kind='qa' and p.created_by=u.id and p.created_at >= $3 and p.created_at < $4)::int qa_checks,
        (select count(*) from policy_checks p join tickets t on t.id=p.ticket_id where ${scope} and p.kind='qa' and p.created_by=u.id and p.outcome='sent_with_issues' and p.created_at >= $3 and p.created_at < $4)::int qa_overrides,
        (select avg(s.rating) from csat_surveys s join tickets t on t.id=s.ticket_id where ${scope} and s.agent_id=u.id and s.answered_at >= $3 and s.answered_at < $4) csat_avg,
        (select count(*) from csat_surveys s join tickets t on t.id=s.ticket_id where ${scope} and s.agent_id=u.id and s.answered_at >= $3 and s.answered_at < $4)::int csat_count
      from users u where u.client_id=$1 and u.role in ('admin', 'agent') order by name`);

    const stores = await q(`${FRT} select s.id, s.name, (select count(*) from created c where c.store_id=s.id)::int created,
        (select percentile_cont(0.5) within group (order by extract(epoch from first_out - first_in) / 60) from resp where resp.store_id=s.id and first_out is not null) frt
      from stores s where s.client_id=$1 and ($2::int is null or s.id=$2) order by s.name`);

    const channels = await q(`select t.channel, count(*)::int created from tickets t where ${scope} and t.created_at >= $3 and t.created_at < $4 group by t.channel order by t.channel`);

    const daily = await q(`select to_char(d, 'YYYY-MM-DD') as day,
        (select count(*) from tickets t where ${scope} and t.created_at >= $3 and t.created_at < $4 and (t.created_at at time zone $5)::date = d)::int created,
        (select count(*) from tickets t where ${scope} and t.closed_at >= $3 and t.closed_at < $4 and (t.closed_at at time zone $5)::date = d)::int closed
      from generate_series($6::date, $7::date, interval '1 day') d order by d`, [...P, from, to]);

    const [qa] = await q(`select count(*)::int checks, count(*) filter (where p.result->>'verdict'='pass')::int passed,
        count(*) filter (where p.outcome='sent_with_issues')::int sent_with_issues
      from policy_checks p join tickets t on t.id=p.ticket_id where ${scope} and p.kind='qa' and p.created_at >= $3 and p.created_at < $4`);

    const [cs] = await q(`select count(*)::int n, avg(s.rating) avg, count(*) filter (where s.rating >= 4)::int happy
      from csat_surveys s join tickets t on t.id=s.ticket_id where ${scope} and s.answered_at >= $3 and s.answered_at < $4`);
    // Stars per agent (who the survey is credited to) and overall.
    const starRows = await q(`select s.agent_id, coalesce(nullif(u.name, ''), u.email, 'No agent') as name, s.rating, count(*)::int n,
        count(*) filter (where coalesce(trim(s.comment), '') <> '')::int said
      from csat_surveys s join tickets t on t.id=s.ticket_id left join users u on u.id=s.agent_id
      where ${scope} and s.answered_at >= $3 and s.answered_at < $4 and s.rating is not null group by 1, 2, 3`);
    const blank = () => ({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 });
    const stars = blank();
    const agentStars = new Map();
    for (const x of starRows) {
      stars[x.rating] += x.n;
      const k = x.agent_id ?? 'none';
      if (!agentStars.has(k)) agentStars.set(k, { id: x.agent_id, name: x.name, count: 0, sum: 0, happy: 0, comments: 0, stars: blank() });
      const a = agentStars.get(k);
      a.count += x.n; a.sum += x.rating * x.n; a.happy += x.rating >= 4 ? x.n : 0; a.comments += x.said; a.stars[x.rating] += x.n;
    }
    const csatByAgent = [...agentStars.values()].map(({ sum, happy, ...a }) => ({ ...a, average: Math.round((sum / a.count) * 10) / 10, happyPct: Math.round((happy / a.count) * 100) }))
      .sort((a, b) => b.average - a.average || b.count - a.count);

    const recent = await q(`select s.rating, s.comment, s.answered_at, t.id ticket_id, t.subject, c.name customer, coalesce(nullif(u.name, ''), u.email) agent
      from csat_surveys s join tickets t on t.id=s.ticket_id left join customers c on c.id=t.customer_id left join users u on u.id=s.agent_id
      where ${scope} and s.answered_at >= $3 and s.answered_at < $4 order by s.answered_at desc limit 20`);

    // Chargebacks: cases opened and results reached in the range; open cases and deadlines as of now.
    const [dp] = await q(`select
        count(*) filter (where d.created_at >= $3 and d.created_at < $4)::int opened,
        count(*) filter (where d.status='won' and d.outcome_at >= $3 and d.outcome_at < $4)::int won,
        count(*) filter (where d.status='lost' and d.outcome_at >= $3 and d.outcome_at < $4)::int lost,
        count(*) filter (where d.status='accepted' and d.outcome_at >= $3 and d.outcome_at < $4)::int accepted,
        coalesce(sum(d.amount_won) filter (where d.outcome_at >= $3 and d.outcome_at < $4), 0) amount_won,
        coalesce(sum(d.amount_lost) filter (where d.outcome_at >= $3 and d.outcome_at < $4), 0) amount_lost,
        coalesce(sum(d.amount) filter (where d.status not in ('won','lost','accepted')), 0) amount_pending
      from dispute_cases d join tickets t on t.id=d.ticket_id where ${scope}`);
    const openRows = await q(`select d.status, count(*)::int n from dispute_cases d join tickets t on t.id=d.ticket_id
      where ${scope} and d.status not in ('won','lost','accepted') group by d.status`, P.slice(0, 2));
    const dueSoon = await q(`select d.ticket_id "ticketId", t.subject, d.status, to_char(d.due_date, 'YYYY-MM-DD') "dueDate", d.amount::text amount, d.currency
      from dispute_cases d join tickets t on t.id=d.ticket_id
      where ${scope} and d.status not in ('won','lost','accepted') and d.due_date is not null and d.due_date <= (now() at time zone $3)::date + 3
      order by d.due_date limit 20`, [P[0], P[1], tz]);
    const decided = dp.won + dp.lost;

    // Refunds logged on tickets: money refunded (store credit kept apart), per day / agent / store / reason.
    const PAID = "f.status in ('logged', 'refunded')"; const AT = 'coalesce(f.refunded_at, f.created_at)';
    const RF = `refunds f join tickets t on t.id=f.ticket_id where ${scope} and ${PAID} and ${AT} >= $3 and ${AT} < $4`;
    const cur = (rows) => Object.fromEntries(rows.map((x) => [x.currency, Number(x.sum)]));
    const rTotal = await q(`select f.currency, sum(f.amount) sum, count(*)::int n from ${RF} and f.type='refund' group by f.currency`);
    const rCredit = await q(`select f.currency, sum(f.amount) sum from ${RF} and f.type='store_credit' group by f.currency`);
    const rToday = await q(`select f.currency, sum(f.amount) sum from refunds f join tickets t on t.id=f.ticket_id
      where ${scope} and ${PAID} and f.type='refund' and ${AT} >= (now() at time zone $3)::date::timestamp at time zone $3 group by f.currency`, [P[0], P[1], tz]);
    const rDaily = await q(`select to_char(${AT} at time zone $5, 'YYYY-MM-DD') as day, f.currency, sum(f.amount) sum, count(*)::int n
      from ${RF} and f.type='refund' group by 1, 2 order by 1, 2`, P);
    const rAgent = await q(`select coalesce(nullif(u.name, ''), u.email) as name, f.currency, sum(f.amount) sum, count(*)::int n
      from refunds f join tickets t on t.id=f.ticket_id left join users u on u.id=f.created_by
      where ${scope} and ${PAID} and ${AT} >= $3 and ${AT} < $4 and f.type='refund' group by 1, 2 order by 3 desc`);
    const rStore = await q(`select s.name, f.currency, sum(f.amount) sum, count(*)::int n from refunds f join tickets t on t.id=f.ticket_id left join stores s on s.id=t.store_id
      where ${scope} and ${PAID} and ${AT} >= $3 and ${AT} < $4 and f.type='refund' group by 1, 2 order by 3 desc`);
    const rReason = await q(`select coalesce(f.reason, 'other') reason, f.currency, sum(f.amount) sum, count(*)::int n from ${RF} and f.type='refund' group by 1, 2 order by 3 desc`);
    const rows4 = (rows) => rows.map((x) => ({ ...x, amount: Number(x.sum), count: x.n, sum: undefined, n: undefined }));

    // Minutes in each status per person (overlap of each logged period with the range; an open period runs until last seen).
    const st = await q(`select u.id, coalesce(nullif(u.name, ''), u.email) as name, l.status,
        sum(greatest(0, extract(epoch from (least(coalesce(l.ended_at, least(now(), coalesce(u.last_seen_at, l.started_at) + interval '30 seconds')), $3::timestamptz)
          - greatest(l.started_at, $2::timestamptz))) / 60)) mins
      from status_log l join users u on u.id=l.user_id
      where u.client_id=$1 and l.started_at < $3 and coalesce(l.ended_at, now()) > $2 group by 1, 2, 3`, [P[0], P[2], P[3]]);
    const statusBy = new Map();
    for (const x of st) {
      if (!statusBy.has(x.id)) statusBy.set(x.id, { id: x.id, name: x.name, minutes: { online: 0, break: 0, meeting: 0, unavailable: 0, back_office: 0 } });
      statusBy.get(x.id).minutes[x.status] = Math.round(Number(x.mins));
    }

    return {
      range: { from, to, tz, storeId },
      statusTime: [...statusBy.values()].sort((a, b) => a.name.localeCompare(b.name)),
      refunds: {
        total: cur(rTotal), count: rTotal.reduce((n, x) => n + x.n, 0), storeCredit: cur(rCredit), today: cur(rToday),
        daily: rDaily.map((x) => ({ day: x.day, currency: x.currency, amount: Number(x.sum), count: x.n })),
        byAgent: rows4(rAgent).map(({ name, currency, amount, count }) => ({ name, currency, amount, count })),
        byStore: rows4(rStore).map(({ name, currency, amount, count }) => ({ name, currency, amount, count })),
        byReason: rows4(rReason).map(({ reason, currency, amount, count }) => ({ reason, currency, amount, count })),
      },
      disputes: {
        opened: dp.opened, won: dp.won, lost: dp.lost, accepted: dp.accepted, winRatePct: decided ? Math.round((dp.won / decided) * 100) : null,
        amountWon: Number(dp.amount_won), amountLost: Number(dp.amount_lost), amountPending: Number(dp.amount_pending),
        openByStatus: Object.fromEntries(openRows.map((x) => [x.status, x.n])), dueSoon,
      },
      summary: { created: sum.created, closed: sum.closed, replies: sum.replies, openNow: sum.open_now, firstResponseMedianMinutes: mins(sum.frt), resolutionMedianMinutes: mins(sum.resolution) },
      daily,
      byAgent: agents.filter((a) => a.replies || a.closed || a.qa_checks || a.csat_count).map((a) => ({
        id: a.id, name: a.name, replies: a.replies, closed: a.closed, firstResponseMedianMinutes: mins(a.frt),
        qaChecks: a.qa_checks, qaOverrides: a.qa_overrides, csatAvg: a.csat_avg === null ? null : Math.round(Number(a.csat_avg) * 10) / 10, csatCount: a.csat_count,
      })),
      byStore: stores.map((s) => ({ id: s.id, name: s.name, created: s.created, firstResponseMedianMinutes: mins(s.frt) })),
      byChannel: channels,
      qa: { checks: qa.checks, passed: qa.passed, sentWithIssues: qa.sent_with_issues },
      csat: {
        stars, byAgent: csatByAgent,
        count: cs.n, average: cs.avg === null ? null : Math.round(Number(cs.avg) * 10) / 10, satisfiedPct: cs.n ? Math.round((cs.happy / cs.n) * 100) : null,
        recent: recent.map((x) => ({ rating: x.rating, comment: x.comment, answeredAt: x.answered_at, ticketId: x.ticket_id, subject: x.subject, customer: x.customer, agent: x.agent })),
      },
    };
  }

  const send400 = (res, e) => res.status(400).json({ error: 'invalid', field: e.field });

  r.get('/reports', requireRole('admin', 'observer', 'manager'), async (req, res) => {
    try { res.json(await computeReport(req.user, req.query)); } catch (e) { if (e.status === 400) return send400(res, e); throw e; }
  });

  // Every survey answer in the range (newest first) with filters: agent, stars, store, only with a comment.
  async function feedback(user, query, { limit, offset }) {
    const { storeId, bounds } = await rangeOf(query);
    const vals = [user.client_id, storeId, bounds.s, bounds.e];
    const where = ['t.client_id=$1', '($2::int is null or t.store_id=$2)', 's.answered_at >= $3', 's.answered_at < $4', 's.rating is not null'];
    if (query.agentId) { const a = Number(query.agentId); if (!Number.isInteger(a)) throw bad('agentId'); vals.push(a); where.push(`s.agent_id=$${vals.length}`); }
    if (query.stars) {
      const list = String(query.stars).split(',').map(Number);
      if (!list.length || list.some((n) => !Number.isInteger(n) || n < 1 || n > 5)) throw bad('stars');
      vals.push(list); where.push(`s.rating = any($${vals.length}::int[])`);
    }
    if (query.withComment === 'true') where.push("coalesce(trim(s.comment), '') <> ''");
    const w = where.join(' and ');
    const from = `from csat_surveys s join tickets t on t.id=s.ticket_id left join customers c on c.id=t.customer_id left join users u on u.id=s.agent_id left join stores st on st.id=t.store_id where ${w}`;
    const total = (await pool.query(`select count(*)::int n ${from}`, vals)).rows[0].n;
    const { rows } = await pool.query(`select s.rating, s.comment, s.answered_at "answeredAt", t.id "ticketId", t.subject, c.name customer,
        coalesce(nullif(u.name, ''), u.email) agent, st.name store ${from} order by s.answered_at desc, s.id desc limit ${limit} offset ${offset}`, vals);
    return { total, items: rows };
  }

  r.get('/reports/feedback', requireRole('admin', 'observer', 'manager'), async (req, res) => {
    const size = Math.min(200, Math.max(1, Number(req.query.pageSize) || 50));
    const page = Math.max(1, Number(req.query.page) || 1);
    try { res.json({ page, pageSize: size, ...(await feedback(req.user, req.query, { limit: size, offset: (page - 1) * size })) }); }
    catch (e) { if (e.status === 400) return send400(res, e); throw e; }
  });

  r.get('/reports.xlsx', requireRole('admin', 'observer', 'manager'), async (req, res) => {
    let d;
    try { d = await computeReport(req.user, req.query); } catch (e) { if (e.status === 400) return send400(res, e); throw e; }
    const store = d.range.storeId ? (await pool.query('select name from stores where id=$1 and client_id=$2', [d.range.storeId, req.user.client_id])).rows[0]?.name : null;
    d.surveyResponses = (await feedback(req.user, req.query, { limit: 20000, offset: 0 })).items;
    const buf = await reportWorkbook(d, { company: (await pool.query('select company_name from branding where client_id=$1', [req.user.client_id])).rows[0]?.company_name, store });
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .set('Content-Disposition', `attachment; filename="report_${d.range.from}_to_${d.range.to}.xlsx"`).send(buf);
  });
  return r;
}
