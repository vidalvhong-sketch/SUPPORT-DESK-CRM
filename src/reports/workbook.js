import ExcelJS from 'exceljs';

const STATUS = { online: 'Online', break: 'Break', meeting: 'Meeting', unavailable: 'Unavailable', back_office: 'Back office' };
const DSTATUS = { new: 'New', pending_docs: 'Pending documents', docs_submitted: 'Evidence submitted', under_review: 'Under review (bank)' };
const money = (obj) => Object.entries(obj || {}).map(([c, n]) => `${Number(n).toFixed(2)} ${c}`).join(' · ') || '0.00';
const hrs = (m) => Math.round((m / 60) * 100) / 100;

function sheet(wb, name, columns, rows) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = columns.map(([header, key, width = 16, numFmt]) => ({ header, key, width, style: numFmt ? { numFmt } : {} }));
  ws.getRow(1).font = { bold: true };
  ws.addRows(rows);
  return ws;
}

// The Reports page as an Excel workbook, one sheet per section.
export async function reportWorkbook(d, { company, store } = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = company || 'Support Desk';
  const s = d.summary;
  const sum = wb.addWorksheet('Summary');
  sum.columns = [{ width: 34 }, { width: 40 }];
  sum.addRows([
    ['Report', company || 'Support Desk'],
    ['Dates', `${d.range.from} to ${d.range.to} (${d.range.tz})`],
    ['Store / inbox', store || 'All'],
    [],
    ['Tickets created', s.created], ['Tickets closed', s.closed], ['Open now', s.openNow], ['Replies sent', s.replies],
    ['First response, median (minutes)', s.firstResponseMedianMinutes ?? ''], ['Resolution time, median (minutes)', s.resolutionMedianMinutes ?? ''],
    ['Customer satisfaction (avg of 5)', d.csat.average ?? ''], ['Ratings received', d.csat.count], ['Happy customers (4-5) %', d.csat.satisfiedPct ?? ''],
    ['AI reply checks', d.qa.checks], ['AI checks passed', d.qa.passed], ['Sent despite AI warning', d.qa.sentWithIssues],
    ['Refunded in range', money(d.refunds.total)], ['Refunds count', d.refunds.count], ['Store credit in range', money(d.refunds.storeCredit)],
    ['Chargebacks opened', d.disputes.opened], ['Chargebacks won', d.disputes.won], ['Chargebacks lost', d.disputes.lost], ['Chargebacks accepted / refunded', d.disputes.accepted],
    ['Chargeback win rate %', d.disputes.winRatePct ?? ''], ['Amount won', d.disputes.amountWon], ['Amount lost', d.disputes.amountLost], ['Amount pending (open cases)', d.disputes.amountPending],
  ]);
  sum.getColumn(1).font = { bold: true };
  sum.getCell('A1').font = { bold: true, size: 14 };

  const refundByDay = new Map(d.refunds.daily.map((x) => [`${x.day}|${x.currency}`, x]));
  const currencies = [...new Set(d.refunds.daily.map((x) => x.currency))];
  sheet(wb, 'Per day', [['Day', 'day', 12], ['Created', 'created', 10], ['Closed', 'closed', 10], ...currencies.map((c) => [`Refunded (${c})`, `r_${c}`, 16, '#,##0.00'])],
    d.daily.map((x) => ({ ...x, ...Object.fromEntries(currencies.map((c) => [`r_${c}`, refundByDay.get(`${x.day}|${c}`)?.amount || 0])) })));

  sheet(wb, 'Agents', [['Agent', 'name', 24], ['Replies', 'replies', 10], ['Closed', 'closed', 10], ['First response median (min)', 'firstResponseMedianMinutes', 26],
    ['AI checks', 'qaChecks', 10], ['Sent despite warning', 'qaOverrides', 20], ['Satisfaction (avg)', 'csatAvg', 18], ['Ratings', 'csatCount', 10]], d.byAgent);

  sheet(wb, 'Status time', [['Person', 'name', 24], ...Object.entries(STATUS).map(([k, l]) => [`${l} (hours)`, k, 16, '0.00']), ['Total (hours)', 'total', 14, '0.00']],
    d.statusTime.map((x) => ({ name: x.name, ...Object.fromEntries(Object.entries(x.minutes).map(([k, m]) => [k, hrs(m)])), total: hrs(Object.values(x.minutes).reduce((a, b) => a + b, 0)) })));

  sheet(wb, 'Stores', [['Store / inbox', 'name', 24], ['Created', 'created', 10], ['First response median (min)', 'firstResponseMedianMinutes', 26]], d.byStore);
  sheet(wb, 'Channels', [['Channel', 'channel', 14], ['Created', 'created', 10]], d.byChannel);

  const rf = sheet(wb, 'Refunds', [['Group', 'group', 12], ['Name', 'name', 24], ['Currency', 'currency', 10], ['Amount', 'amount', 14, '#,##0.00'], ['Refunds', 'count', 10]], [
    ...d.refunds.byAgent.map((x) => ({ group: 'Agent', ...x })),
    ...d.refunds.byStore.map((x) => ({ group: 'Store', ...x })),
    ...d.refunds.byReason.map((x) => ({ group: 'Reason', name: x.reason, ...x })),
  ]);
  rf.getColumn('group').font = { bold: true };

  sheet(wb, 'Chargebacks', [['Status (open now)', 'status', 24], ['Cases', 'n', 10]],
    Object.entries(d.disputes.openByStatus).map(([k, n]) => ({ status: DSTATUS[k] || k, n })));
  const cb = wb.getWorksheet('Chargebacks');
  if (d.disputes.dueSoon.length) {
    cb.addRow([]);
    cb.addRow(['Evidence due in the next 3 days']).font = { bold: true };
    cb.addRow(['Due', 'Ticket', 'Subject', 'Status', 'Amount']).font = { bold: true };
    for (const x of d.disputes.dueSoon) cb.addRow([x.dueDate, x.ticketId, x.subject, DSTATUS[x.status] || x.status, x.amount ? `${x.amount} ${x.currency || ''}`.trim() : '']);
  }

  sheet(wb, 'Ratings by agent', [['Agent', 'name', 24], ['Ratings', 'count', 10], ['Average', 'average', 10, '0.0'], ['Happy (4-5) %', 'happyPct', 14],
    ['5 stars', 's5', 9], ['4 stars', 's4', 9], ['3 stars', 's3', 9], ['2 stars', 's2', 9], ['1 star', 's1', 9], ['Comments', 'comments', 11]],
  (d.csat.byAgent || []).map((a) => ({ ...a, s5: a.stars[5], s4: a.stars[4], s3: a.stars[3], s2: a.stars[2], s1: a.stars[1] })));

  sheet(wb, 'Survey responses', [['Answered', 'answeredAt', 18], ['Stars', 'rating', 7], ['Agent', 'agent', 18], ['Store / inbox', 'store', 18], ['Ticket', 'ticketId', 8],
    ['Subject', 'subject', 32], ['Customer', 'customer', 20], ['Comment', 'comment', 60]],
  (d.surveyResponses || d.csat.recent).map((x) => ({ ...x, answeredAt: x.answeredAt ? new Date(x.answeredAt).toISOString().slice(0, 16).replace('T', ' ') : '' })))
    .getColumn('comment').alignment = { wrapText: true, vertical: 'top' };

  return Buffer.from(await wb.xlsx.writeBuffer());
}
