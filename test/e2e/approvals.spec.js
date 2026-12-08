import { test, expect } from '@playwright/test';

test('agent asks for refund approval, store manager approves with a note, agent marks it refunded; manager downloads the report', async ({ browser }) => {
  const errors = [];
  // agent
  const a = await (await browser.newContext()).newPage();
  a.on('pageerror', (e) => errors.push(e.message));
  await a.request.post('/auth/test-login', { data: { email: 'bea@example.com', role: 'agent', name: 'Bea' } });
  await a.goto('/#ticket-1');
  const panel = a.locator('.card.refunds');
  await panel.getByRole('textbox', { name: 'Amount' }).fill('25.00');
  await panel.getByRole('textbox', { name: 'Note' }).fill('Photo shows broken bottle');
  await panel.getByRole('button', { name: 'Ask manager to approve' }).click();
  await expect(panel.locator('.rf-status.st-requested')).toContainText('Waiting for manager approval');

  // store manager
  const m = await (await browser.newContext({ acceptDownloads: true })).newPage();
  m.on('pageerror', (e) => errors.push(e.message));
  await m.request.post('/auth/test-login', { data: { email: 'tyler@example.com', role: 'manager', name: 'Tyler' } });
  await m.goto('/#approvals');
  const nav = m.locator('nav#nav');
  await expect(nav.getByRole('link', { name: /Approvals/ })).toContainText('1');
  await expect(m.getByRole('heading', { name: 'Refund approvals' })).toBeVisible();
  const card = m.locator('.ap-card').first();
  await expect(card).toContainText('#1001');
  await expect(card).toContainText('Photo shows broken bottle');
  await card.getByRole('textbox', { name: 'Internal note (why)' }).fill('Repeat customer, approved.');
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(m.locator('#toast')).toContainText('Approved');
  await m.getByRole('tab', { name: /Approved/ }).click();
  await expect(m.locator('.ap-card').first()).toContainText('Repeat customer, approved.');
  await m.screenshot({ path: 'test-results/approvals.png', fullPage: true });
  const [dl] = await Promise.all([m.waitForEvent('download'), m.getByRole('button', { name: 'Download (Excel)' }).click()]);
  expect(dl.suggestedFilename()).toMatch(/^refund-approvals-.*\.xlsx$/);
  // managers do not get the reply box
  await m.goto('/#ticket-1');
  await expect(m.locator('.composer')).toHaveCount(0);

  // agent sees the decision and marks it refunded
  await a.reload();
  await expect(panel.locator('.rf-status.st-approved')).toContainText('Approved by Tyler');
  await expect(a.locator('.timeline')).toContainText('Repeat customer, approved.');
  await panel.getByRole('button', { name: 'Mark as refunded' }).click();
  await expect(panel.locator('.rf-status.st-refunded')).toBeVisible();
  await a.screenshot({ path: 'test-results/approvals-agent.png' });
  expect(errors).toEqual([]);
});
