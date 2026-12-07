// Cells that start with = + - @ (or tab/CR) are prefixed with ' so spreadsheets don't run them as formulas.
const safe = (s) => (/^[=+\-@\t\r]/.test(s) ? "'" + s : s);
const q = (v) => '"' + safe(String(v ?? '')).replace(/"/g, '""') + '"';
export const BOM = '﻿'; // lets Excel read accents and emoji correctly
export const CSV_HEADER = ['Ticket #', 'Store', 'Channel', 'Status', 'Priority', 'Assignee', 'Tags', 'Customer', 'Email', 'Subject',
  'Created', 'Last activity', 'Closed', 'Customer messages', 'Agent replies', 'First response (min)', 'Satisfaction'];

export function toCsv(rows) {
  const lines = [CSV_HEADER.map(q).join(',')];
  for (const r of rows) {
    lines.push([r.number, r.store, r.channel, r.status, r.priority, r.assignee, (r.tags || []).join('; '), r.customer, r.email, r.subject,
      r.created, r.activity, r.closed, r.customerMessages, r.agentReplies, r.firstResponseMin, r.rating].map(q).join(','));
  }
  return BOM + lines.join('\n') + '\n';
}
