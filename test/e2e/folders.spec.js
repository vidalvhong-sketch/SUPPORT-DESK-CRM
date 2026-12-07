import { test, expect } from '@playwright/test';

test('move a ticket to a folder, see it under Folders in the menu, and add a folder in Settings', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.request.post('/auth/test-login', { data: { email: 'fran@example.com', role: 'admin', name: 'Fran' } });
  await page.goto('/#ticket-1');
  await expect(page.locator('.conv-head .tnum')).toContainText('#1001');
  await expect(page.locator('.tk .tnum').first()).toHaveText('#1001');
  await page.getByRole('searchbox', { name: 'Search tickets' }).fill('#1001');
  await expect(page.locator('.tk')).toHaveCount(1);
  await page.getByRole('searchbox', { name: 'Search tickets' }).fill('');
  const nav = page.locator('nav#nav');
  for (const f of ['Escalation', 'Urgent', 'Spam']) await expect(nav.getByRole('button', { name: new RegExp(f) })).toBeVisible();
  await page.getByRole('combobox', { name: 'Folder' }).selectOption({ label: 'Escalation' });
  await expect(nav.getByRole('button', { name: /Escalation/ })).toContainText('1');
  await expect(page.locator('.tk .badge.folder')).toContainText('Escalation');
  await nav.getByRole('button', { name: /Escalation/ }).click();
  await expect(page.locator('.queue-head h2')).toHaveText('Escalation');
  await expect(page.locator('.tk')).toHaveCount(1);
  await page.locator('.tk').first().click();
  await page.getByRole('combobox', { name: 'Folder' }).selectOption({ label: 'No folder' });
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('textbox', { name: 'Folder name' }).fill('Wholesale');
  await page.getByRole('button', { name: 'Add folder' }).click();
  await expect(nav.getByRole('button', { name: /Wholesale/ })).toBeVisible();
  await page.screenshot({ path: 'test-results/folders.png', fullPage: true });
  expect(errors).toEqual([]);
});
