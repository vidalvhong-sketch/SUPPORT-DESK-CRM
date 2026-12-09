import { test, expect } from '@playwright/test';

test('admin sets the store’s text number; an agent replies by text from an SMS ticket and it goes out through Telnyx', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.request.post('/auth/test-login', { data: { email: 'hal@example.com', role: 'admin', name: 'Hal' } });
  await page.goto('/#integrations');
  const box = page.locator('.phone-setup').first();
  await box.getByRole('textbox', { name: 'Phone and text number' }).fill('(312) 555-0100');
  await box.getByRole('button', { name: 'Save number' }).click();
  await expect(page.locator('.phone-setup').first().locator('code')).toHaveText('+13125550100');

  const stores = (await (await page.request.get('/api/stores')).json()).stores;
  const storeId = stores.find((s) => s.phoneNumber === '+13125550100').id;
  const t = await (await page.request.post('/api/tickets', { data: { channel: 'sms', storeId, direction: 'in', contact: '+1 773 555 0002', customerName: 'Rob', subject: 'Order?', text: 'Where is my order?' } })).json();
  await page.goto(`/#ticket-${t.id}`);
  await expect(page.getByRole('button', { name: /Reply via/ })).toContainText('Text (SMS)');
  await expect(page.locator('.composer button[type=submit]')).toHaveText('Send text');
  await expect(page.getByRole('button', { name: 'Send text & Close' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Message' }).fill('It ships today! - Hal');
  await page.locator('.composer button[type=submit]').click();
  await expect(page.locator('.timeline .msg').last()).toContainText('It ships today!');
  const sent = await (await page.request.get('/api/test/telnyx-sent')).json();
  expect(sent.at(-1).body).toEqual({ from: '+13125550100', to: '+17735550002', text: 'It ships today! - Hal' });
  expect(errors).toEqual([]);
});
