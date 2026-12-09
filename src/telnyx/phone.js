// Phone numbers: US-style input becomes E.164 (+1XXXXXXXXXX); anything already starting with + keeps its digits.
export function toE164(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (raw.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? '+' + digits : undefined;
  if (digits.length === 10) return '+1' + digits;
  if (digits.length === 11 && digits.startsWith('1')) return '+' + digits;
  return undefined;
}
// Customers reached by phone are stored as "<E.164>@phone.local" so call, SMS and logged tickets line up.
export const phoneEmail = (e164) => `${e164}@phone.local`;
export const phoneOf = (email) => (String(email || '').endsWith('@phone.local') ? String(email).slice(0, -'@phone.local'.length) : null);
