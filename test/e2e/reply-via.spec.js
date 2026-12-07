import { test, expect } from '@playwright/test';

test('reply box shows where the reply goes and switches between email, chat, text, call, note and forward', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.request.post('/auth/test-login', { data: { email: 'ana@example.com', role: 'admin', name: 'Ana' } });
  await page.goto('/#ticket-1');
  const via = page.getByRole('button', { name: /Reply via/ });
  await expect(via).toContainText('Email');
  await expect(page.locator('.composer .to')).toContainText('maria@example.com');
  await expect(page.getByRole('button', { name: 'Save draft & Close' })).toBeVisible();
  await via.click();
  const menu = page.getByRole('menu');
  await page.screenshot({ path: 'test-results/reply-via-menu.png' });
  for (const name of ['Email', 'Chat', 'Text (SMS)', 'Call', 'Internal note', 'Forward']) await expect(menu.getByRole('menuitemradio', { name })).toBeVisible();
  await menu.getByRole('menuitemradio', { name: 'Internal note' }).click();
  await expect(page.getByRole('button', { name: 'Add note', exact: true })).toBeVisible();
  await expect(page.locator('.composer .to')).toContainText('Only your team');
  await via.click();
  await page.getByRole('menuitemradio', { name: 'Forward' }).click();
  await expect(page.getByRole('textbox', { name: 'Forward to' })).toBeVisible();
  await expect(page.locator('.composer button[type=submit]')).toHaveText(/forward/i);
  await via.click();
  await page.getByRole('menuitemradio', { name: 'Call' }).click();
  await expect(page.locator('.composer button[type=submit]')).toHaveText('Log call');
  await page.getByRole('textbox', { name: 'Message' }).fill('Called Maria, sending a new tracking link.');
  await page.getByRole('button', { name: 'Log & Close' }).click();
  const last = page.locator('.timeline .msg').last();
  await expect(last).toContainText('Called Maria');
  await expect(last.locator('.pill.ch-call')).toBeVisible();
  await expect(page.locator('.conv-head .pill.st-closed')).toBeVisible();
  await page.screenshot({ path: 'test-results/reply-via.png' });
  expect((await page.request.patch('/api/tickets/1', { data: { status: 'open' } })).ok()).toBeTruthy(); // other tests expect the ticket open
  expect(errors).toEqual([]);
});
