import { test, expect } from '@playwright/test';

test('each message shows only its new text; the old quoted emails open with the ··· button', async ({ page }) => {
  await page.request.post('/auth/test-login', { data: { email: 'ana@example.com', role: 'admin', name: 'Ana' } });
  const r = await page.request.post('/api/tickets/1/log', { data: { direction: 'in', channel: 'email', text: 'Still waiting!\n\nOn Mon, Dec 7, 2026 at 11:58 AM Maria <maria@example.com> wrote:\n> Where is my order?' } });
  expect(r.ok()).toBeTruthy();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/#ticket-1');
  await page.getByRole('button', { name: 'Copy ticket number #1001' }).click();
  await expect(page.locator('#toast')).toContainText('#1001 copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('#1001');
  const msg = page.locator('.timeline .msg', { hasText: 'Still waiting!' });
  await expect(msg.locator('.tx:not(.quoted)')).toHaveText('Still waiting!');
  await expect(msg.locator('.quoted')).toBeHidden();
  await msg.getByRole('button', { name: 'Show earlier messages' }).click();
  await expect(msg.locator('.quoted')).toBeVisible();
  await expect(msg.locator('.quoted')).toContainText('Where is my order?');
});
