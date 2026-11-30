import { test, expect } from '@playwright/test';

test('one person switching to Dark and Large does not change another person\'s screen', async ({ browser }) => {
  const ana = await (await browser.newContext()).newPage();
  const ben = await (await browser.newContext()).newPage();
  await ana.request.post('/auth/test-login', { data: { email: 'ana@example.com', role: 'agent', name: 'Ana' } });
  await ben.request.post('/auth/test-login', { data: { email: 'ben@example.com', role: 'agent', name: 'Ben' } });
  await ana.goto('/#settings');
  await ana.getByRole('radio', { name: 'Dark' }).check();
  await ana.getByRole('radio', { name: 'Large' }).check();
  await expect(ana.locator('html')).toHaveAttribute('data-theme', 'dark');
  await ana.reload();
  await expect(ana.locator('html')).toHaveAttribute('data-theme', 'dark');
  await ben.goto('/#open');
  await expect(ben.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(ben.locator('html')).not.toHaveAttribute('data-text', 'large');
});
