import { test, expect } from '@playwright/test';

test('Help Center is in the menu, shows sections for the role, and search filters them', async ({ browser }) => {
  const agent = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await agent.request.post('/auth/test-login', { data: { email: 'ana@example.com', role: 'agent', name: 'Ana' } });
  await agent.goto('/#open');
  await agent.getByRole('link', { name: 'Help Center' }).click();
  await expect(agent.getByRole('heading', { name: 'Help Center' })).toBeVisible();
  await expect(agent.getByRole('heading', { name: 'Answering a ticket' })).toBeVisible();
  await expect(agent.getByRole('heading', { name: 'Chargebacks' })).toHaveCount(0);
  // quick "How do I…" guide, filtered by role
  const howto = agent.locator('#help-howto');
  await expect(howto.getByRole('heading', { name: 'How do I change…? (quick guide)' })).toBeVisible();
  await expect(howto).toContainText('Move a ticket into a folder');
  await expect(howto).toContainText('Change my theme');
  await expect(howto).not.toContainText('Add or rename a folder');
  await expect(agent.getByRole('heading', { name: 'Changing a ticket' })).toBeVisible();
  await expect(agent.getByRole('heading', { name: 'My own settings' })).toBeVisible();
  await agent.getByLabel('Search help').fill('refund');
  await expect(agent.getByRole('heading', { name: 'Logging refunds' })).toBeVisible();
  await expect(agent.getByRole('heading', { name: 'First sign-in (5 minutes)' })).toBeHidden();
  await agent.getByLabel('Search help').fill('zzzz');
  await expect(agent.getByText('Nothing matches')).toBeVisible();

  const admin = await (await browser.newContext()).newPage();
  await admin.request.post('/auth/test-login', { data: { email: 'boss@example.com', role: 'admin', name: 'Boss' } });
  await admin.goto('/#help');
  await expect(admin.getByRole('heading', { name: 'Integrations: connecting stores, email and Shopify' })).toBeVisible();
  await expect(admin.getByRole('heading', { name: 'Settings admins can change' })).toBeVisible();
  await expect(admin.locator('#help-howto')).toContainText('Add or rename a folder');
  await expect(admin.locator('#help-integrations')).toContainText('Forward a copy of incoming mail to');
  await expect(admin.locator('#help-integrations')).toContainText('cancel');
  await admin.getByLabel('Search help').fill('app password');
  await expect(admin.getByRole('heading', { name: 'Answering a ticket' })).toBeHidden();
  await expect(admin.getByRole('heading', { name: 'Integrations: connecting stores, email and Shopify' })).toBeVisible();
  await expect(agent.getByRole('heading', { name: 'Settings admins can change' })).toHaveCount(0);
  await admin.getByLabel('Search help').fill('');
  await expect(admin.getByRole('heading', { name: 'Reports, Team and downloads' })).toBeVisible();
  await admin.getByLabel('Search help').fill('Only with a comment');
  await expect(admin.getByRole('heading', { name: 'Reports, Team and downloads' })).toBeVisible();

  const cb = await (await browser.newContext()).newPage();
  await cb.request.post('/auth/test-login', { data: { email: 'cb@example.com', role: 'chargeback', name: 'Carla' } });
  await cb.goto('/#help');
  await expect(cb.getByRole('heading', { name: 'Chargebacks' })).toBeVisible();
  await expect(cb.getByRole('heading', { name: 'Answering a ticket' })).toHaveCount(0);
  await expect(cb.locator('#help-howto')).toContainText('Update a chargeback case');
  await expect(cb.locator('#help-howto')).not.toContainText('Move a ticket into a folder');
});
