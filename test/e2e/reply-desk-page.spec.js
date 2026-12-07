import { test, expect } from '@playwright/test';

test('Reply Desk opens from a ticket with the conversation filled in, writes a reply and puts it back in the ticket', async ({ page, context }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.request.post('/auth/test-login', { data: { email: 'ana@example.com', role: 'admin', name: 'Ana' } });
  await page.goto('/#ticket-1');
  const [desk] = await Promise.all([context.waitForEvent('page'), page.locator('.composer').getByRole('link', { name: /Reply Desk/ }).click()]);
  desk.on('pageerror', (e) => errors.push(e.message));
  await desk.waitForLoadState();
  await expect(desk.getByText('Virtuality CRM Reply Desk')).toBeVisible();
  await expect(desk.locator('.rd-ticket .tnum')).toHaveText('#1001');
  await expect(desk.getByRole('textbox', { name: 'Customer message' })).not.toHaveValue('');
  await expect(desk.locator('.rd-thread summary')).toContainText('Conversation so far');
  await expect(desk.getByRole('textbox', { name: 'Customer name' })).toHaveValue('Maria');
  await desk.getByRole('button', { name: 'Instagram DM' }).click();
  await expect(desk.getByRole('button', { name: 'Instagram DM' })).toHaveAttribute('aria-pressed', 'true');
  await desk.getByRole('button', { name: 'Generate reply' }).click();
  await expect(desk.getByRole('textbox', { name: 'Generated reply, editable' })).toContainText('Hi Maria');
  await expect(desk.locator('.rd-checks')).toContainText('Confirm the order number');
  // admin adds a store policy from the desk
  await desk.getByRole('button', { name: '+ Add store policy' }).click();
  await desk.getByRole('textbox', { name: 'Policy section name' }).fill('Shipping');
  await desk.getByRole('textbox', { name: 'Policy text' }).fill('Orders ship within 2 business days.');
  await desk.getByRole('button', { name: 'Save policy' }).click();
  await expect(desk.locator('.rd-pol', { hasText: 'Shipping' })).toBeVisible();
  // saved rule
  await desk.getByRole('textbox', { name: 'New rule' }).fill('Always thank the customer for their patience.');
  await desk.getByRole('button', { name: 'Add rule' }).click();
  await expect(desk.locator('.rd-rules')).toContainText('Always thank the customer');
  await desk.screenshot({ path: 'test-results/reply-desk-page.png', fullPage: true });
  // back into the ticket
  await desk.getByRole('button', { name: 'Put in ticket #1001' }).click();
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue(/Hi Maria/);
  expect(errors).toEqual([]);
});
