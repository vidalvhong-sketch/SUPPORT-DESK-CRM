const safe = (s) => (/^[=+\-@\t\r]/.test(s) ? "'" + s : s);
const q = (v) => '"' + safe(String(v ?? '')).replace(/"/g, '""') + '"';
export const CSV_HEADER = ['Ticket', 'Store', 'Channel', 'Status', 'Priority', 'Assignee', 'Tags', 'Customer', 'Email', 'Subject', 'Last activity'];
export function toCsv(tickets) {
  const lines = [CSV_HEADER.map(q).join(',')];
  for (const t of tickets) {
    lines.push([t.id, t.storeName, t.channel, t.status, t.priority, t.assignee?.name || '', t.tags.join('; '), t.customer.name, t.customer.email, t.subject,
      t.lastMessageAt ? new Date(t.lastMessageAt).toISOString() : ''].map(q).join(','));
  }
  return lines.join('\n') + '\n';
}
