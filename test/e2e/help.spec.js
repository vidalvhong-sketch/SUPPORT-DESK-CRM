import { test, expect } from '@playwright/test';

test('Help Center is in the menu, shows sections for the role, and search filters them', async ({ browser }) => {
  const agent = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await agent.request.post('/auth/test-login', { data: { email: 'ana@example.com', role: 'agent', name: 'Ana' } });
  await agent.goto('/#open');
  await agent.getByRole('link', { name: 'Help Center' }).click();
  await expect(agent.getByRole('heading', { name: 'Help Center' })).toBeVisible();
  await expect(agent.getByRole('heading', { name: 'Answering a ticket' })).toBeVisible();
  await expect(agent.getByRole('heading', { name: 'Chargebacks' })).toHaveCount(0);
  await agent.getByLabel('Search help').fill('refund');
  await expect(agent.getByRole('heading', { name: 'Logging refunds' })).toBeVisible();
  await expect(agent.getByRole('heading', { name: 'First sign-in (5 minutes)' })).toBeHidden();
  await agent.getByLabel('Search help').fill('zzzz');
  await expect(agent.getByText('Nothing matches')).toBeVisible();

  const cb = await (await browser.newContext()).newPage();
  await cb.request.post('/auth/test-login', { data: { email: 'cb@example.com', role: 'chargeback', name: 'Carla' } });
  await cb.goto('/#help');
  await expect(cb.getByRole('heading', { name: 'Chargebacks' })).toBeVisible();
  await expect(cb.getByRole('heading', { name: 'Answering a ticket' })).toHaveCount(0);
});
