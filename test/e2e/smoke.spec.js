import { test, expect } from '@playwright/test';

test('agent signs in, reads a ticket with Shopify data, and keeps Coffee + Large display', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const r = await page.request.post('/auth/test-login', { data: { email: 'ana@example.com', role: 'admin', name: 'Ana' } });
  expect(r.ok()).toBeTruthy();
  await page.goto('/');
  await expect(page.locator('.brand .company-name')).toHaveText('Purenyx Support');
  await expect(page.locator('#mode-badge')).toContainText('drafts');
  // colour cues: status dot on every row, coloured view dots, coloured side cards, avatar
  await expect(page.locator('.tk .dot.st-open').first()).toBeVisible();
  await expect(page.locator('nav .nv .vdot').first()).toBeVisible();
  await page.getByRole('button', { name: /Where is my order/ }).click();
  await expect(page.locator('.conv-head .pill.st-open')).toBeVisible();
  await expect(page.locator('.side .card.k-customer .avatar')).toBeVisible();
  await expect(page.locator('.side .card.k-ticket')).toBeVisible();
  await expect(page.locator('.timeline .msg').first()).toContainText('<script>alert(1)</script>');
  await expect(page.locator('.side')).toContainText('#4821');
  await expect(page.getByRole('link', { name: 'Track 1Z999' })).toBeVisible();
  await page.getByRole('button', { name: 'Check policy' }).click();
  await expect(page.locator('.side')).toContainText('Offer store credit.');
  await expect(page.locator('.side')).toContainText('Confidence: high');
  await page.getByRole('button', { name: 'Draft with AI' }).click();
  await expect(page.locator('.composer textarea')).toHaveValue('Hi Maria, we can offer store credit.');
  await expect(page.getByRole('button', { name: 'Save as draft' })).toBeVisible();
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('radio', { name: 'Coffee', exact: true }).check();
  await page.getByRole('radio', { name: 'Large', exact: true }).check();
  await page.waitForTimeout(400);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'coffee');
  await expect(page.locator('html')).toHaveAttribute('data-text', 'large');
  await page.screenshot({ path: 'test-results/settings-coffee.png', fullPage: true });
  await page.goto('/#ticket-1');
  await expect(page.locator('.side')).toContainText('#4821');
  await page.screenshot({ path: 'test-results/ticket-coffee.png', fullPage: true });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    await page.screenshot({ path: `test-results/ticket-${theme}.png`, fullPage: true });
  }
  expect(errors).toEqual([]);
});
