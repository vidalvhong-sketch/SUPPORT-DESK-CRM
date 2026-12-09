import { test, expect } from '@playwright/test';

// A stand-in for the Telnyx browser library: records what the desk asks it to do and lets the test play calls.
const FAKE_SDK = `
window.__phone = { made: [], answered: 0, hungUp: 0 };
class FakeCall {
  constructor(o, dir) { this.id = 'c' + Math.random(); this.options = o; this.direction = dir; this.state = 'new'; }
  set(s) { this.state = s; window.__phone.client.emit({ type: 'callUpdate', call: this }); }
  answer() { window.__phone.answered++; this.set('active'); }
  hangup() { window.__phone.hungUp++; this.set('hangup'); }
  hold() { this.set('held'); } unhold() { this.set('active'); } muteAudio() {} unmuteAudio() {}
}
window.TelnyxWebRTC = { TelnyxRTC: class {
  constructor(o) { this.o = o; this.h = {}; window.__phone.client = this; window.__phone.token = o.login_token; }
  on(n, f) { this.h[n] = f; } connect() {}
  emit(n) { this.h['telnyx.notification'] && this.h['telnyx.notification'](n); }
  newCall(o) { const c = new FakeCall(o, 'outbound'); window.__phone.made.push(o); window.__phone.last = c; return c; }
  ring(from, ticket) { const c = new FakeCall({ remoteCallerNumber: from, customHeaders: [{ name: 'X-Desk-Ticket', value: String(ticket) }] }, 'inbound'); window.__phone.last = c; c.set('ringing'); }
} };`;

test('incoming calls ring in the desk and open the ticket; agents call customers from a ticket and the call is noted', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/vendor/telnyx-webrtc.js', (r) => r.fulfill({ contentType: 'application/javascript', body: FAKE_SDK }));
  await page.request.post('/auth/test-login', { data: { email: 'pia@example.com', role: 'admin', name: 'Pia' } });
  const store = await (await page.request.post('/api/stores', { data: { name: 'Call Store', shopDomain: 'call-store.myshopify.com' } })).json().catch(() => null);
  const stores = (await (await page.request.get('/api/stores')).json()).stores;
  const storeId = (store?.store?.id) || stores[0].id;
  await page.request.put(`/api/stores/${storeId}/phone`, { data: { phoneNumber: '+13125550177' } });
  const t = await (await page.request.post('/api/tickets', { data: { channel: 'call', storeId, direction: 'in', contact: '+1 773 555 0099', customerName: 'Cal', subject: 'Call me', text: 'Please call' } })).json();

  await page.goto('/#queue');
  await expect.poll(() => page.evaluate(() => window.__phone?.token)).toBe('fake.jwt');

  // Incoming
  await page.evaluate((id) => window.__phone.client.ring('+17735550099', id), t.id);
  const bar = page.getByRole('region', { name: 'Phone' });
  await expect(bar).toContainText('Incoming call · +17735550099');
  await bar.getByRole('button', { name: 'Answer' }).click();
  await expect(page).toHaveURL(new RegExp(`#ticket-${t.id}$`));
  await expect(bar).toContainText('On a call');
  await bar.getByRole('button', { name: 'Hold' }).click();
  await expect(bar).toContainText('On hold');
  await bar.getByRole('button', { name: 'Hang up' }).click();
  await expect(bar).toBeHidden();

  // Outbound from the ticket
  await page.reload();
  await page.getByRole('button', { name: /Call customer · \+17735550099/ }).click();
  await expect(bar).toContainText('Calling · +17735550099');
  expect(await page.evaluate(() => window.__phone.made[0])).toMatchObject({ destinationNumber: '+17735550099', callerNumber: '+13125550177' });
  await page.evaluate(() => window.__phone.last.set('active'));
  await expect(bar).toContainText('On a call');
  await page.evaluate(() => window.__phone.last.hangup());
  await expect(page.locator('.timeline')).toContainText('Pia called +17735550099');
  expect(errors).toEqual([]);
});
