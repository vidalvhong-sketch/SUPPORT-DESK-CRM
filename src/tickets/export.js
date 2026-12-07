import { buildFilter } from './repo.js';
import { toCsv } from './csv.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_FIELDS = { created: 't.created_at', activity: 't.last_message_at', closed: 't.closed_at' };
const MAX_ROWS = 50000;
const tzOk = new Map();

// Ticket download for spreadsheets (Excel, Google Sheets): queue filters + an optional date range in the viewer's time zone.
export function exportHandler({ pool }) {
  return async (req, res) => {
    const { from, to } = req.query;
    const tz = String(req.query.tz || 'UTC');
    const dateField = String(req.query.dateField || 'created');
    if (!DATE_FIELDS[dateField]) return res.status(400).json({ error: 'invalid', field: 'dateField' });
    if (tz.length > 64) return res.status(400).json({ error: 'invalid', field: 'tz' });
    if (!tzOk.has(tz)) tzOk.set(tz, (await pool.query('select 1 from pg_timezone_names where name=$1', [tz])).rowCount > 0);
    if (!tzOk.get(tz)) return res.status(400).json({ error: 'invalid', field: 'tz' });
    const ranged = from || to;
    if (ranged) {
      if (!DAY.test(from || '') || !DAY.test(to || '') || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) return res.status(400).json({ error: 'invalid', field: 'dates' });
      const span = (Date.parse(to) - Date.parse(from)) / 86400000;
      if (span < 0 || span > 366) return res.status(400).json({ error: 'invalid', field: 'dates' });
    }

    const { where, vals } = buildFilter(req.user, req.query);
    const add = (v) => { vals.push(v); return `$${vals.length}`; };
    const TZ = add(tz);
    let range = '';
    if (ranged) {
      const col = DATE_FIELDS[dateField];
      range = ` and ${col} >= (${add(from)}::date)::timestamp at time zone ${TZ} and ${col} < (${add(to)}::date + 1)::timestamp at time zone ${TZ}`;
    }
    const fmt = (col) => `to_char(${col} at time zone ${TZ}, 'YYYY-MM-DD HH24:MI')`;
    const { rows } = await pool.query(`select t.number, s.name store, t.channel, t.status, t.priority, u.name assignee, t.tags,
        c.name customer, c.email, t.subject, ${fmt('t.created_at')} created, ${fmt('t.last_message_at')} activity, ${fmt('t.closed_at')} closed,
        (select count(*) from messages m where m.ticket_id=t.id and m.direction='in')::int "customerMessages",
        (select count(*) from messages m where m.ticket_id=t.id and m.direction='out' and m.kind='message')::int "agentReplies",
        (select round(extract(epoch from (o.created_at - i.first_in)) / 60)::int from
          (select min(m.created_at) first_in from messages m where m.ticket_id=t.id and m.direction='in') i
          join lateral (select m.created_at from messages m where m.ticket_id=t.id and m.direction='out' and m.kind='message' and m.created_at >= i.first_in order by m.created_at, m.id limit 1) o on true) "firstResponseMin",
        (select s2.rating from csat_surveys s2 where s2.ticket_id=t.id) rating
      from tickets t left join customers c on c.id=t.customer_id left join stores s on s.id=t.store_id left join users u on u.id=t.assignee_id
      where ${where}${range} order by t.created_at desc, t.id desc limit ${MAX_ROWS}`, vals);
    const name = ranged ? `tickets_${from}_to_${to}.csv` : 'tickets.csv';
    res.set('Content-Type', 'text/csv; charset=utf-8').set('Content-Disposition', `attachment; filename="${name}"`).send(toCsv(rows.map((r) => ({ ...r, email: r.email && r.email.endsWith('@phone.local') ? '' : r.email }))));
  };
}
