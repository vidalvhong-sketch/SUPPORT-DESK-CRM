import { test, expect } from '@playwright/test';

// The fake shop and the test desk both run on this machine; Chrome's local-network protection would block that.
// Real stores call the desk's public address, so this only matters in the test.
test.use({ launchOptions: { executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessRespectPreflightResults,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights'] } });

test('a shopper chats from the store’s website, the agent answers from the CRM, and the reply shows in the bubble', async ({ browser, baseURL }) => {
  const errors = [];
  // admin switches chat on for the store and copies the snippet
  const admin = await (await browser.newContext()).newPage();
  admin.on('pageerror', (e) => errors.push(e.message));
  await admin.request.post('/auth/test-login', { data: { email: 'gil@example.com', role: 'admin', name: 'Gil Santos' } });
  await admin.request.put('/api/me/status', { data: { status: 'online' } });
  await admin.goto('/#integrations');
  const chatBox = admin.locator('.chat-setup').first();
  await chatBox.getByRole('checkbox', { name: 'Show the chat bubble on this store’s website' }).check();
  await chatBox.getByRole('textbox', { name: 'Greeting' }).fill('Hi! Ask us anything.');
  await chatBox.getByRole('button', { name: 'Save chat settings' }).click();
  await expect(chatBox.locator('code.snippet')).toContainText('/chat/widget.js');
  const snippet = await chatBox.locator('code.snippet').innerText();
  const key = snippet.match(/data-key="([^"]+)"/)[1];

  // shopper on the store's website (another origin)
  const shop = await (await browser.newContext()).newPage();
  shop.on('pageerror', (e) => errors.push(e.message));
  const shopUrl = baseURL.replace('localhost', '127.0.0.1') + '/fake-shop/products/serum'; // another origin, like a real store
  await shop.route('**/fake-shop/**', (r) => r.fulfill({ contentType: 'text/html', body: `<html><body><h1>Purenyx shop</h1><script src="${baseURL}/chat/widget.js" data-key="${key}" async></script></body></html>` }));
  await shop.goto(shopUrl);
  const w = shop.locator('#sd-chat');
  await w.getByRole('button', { name: 'Chat with us' }).click();
  await expect(w.getByText('Hi! Ask us anything.')).toBeVisible();
  await expect(w.getByText('We’re online')).toBeVisible();
  await w.getByRole('textbox', { name: 'Your name' }).fill('Lia');
  await w.getByRole('textbox', { name: 'Your email' }).fill('lia@example.com');
  await w.getByRole('textbox', { name: 'Your message' }).fill('Do you ship to Canada?');
  await w.getByRole('button', { name: 'Start chat' }).click();
  await expect(w.locator('.m.you')).toHaveText(/Do you ship to Canada\?/);

  // agent answers in the CRM with Reply via → Chat
  await admin.goto('/#queue');
  await admin.locator('.tk', { hasText: 'Lia' }).click();
  await expect(admin.getByRole('button', { name: /Reply via/ })).toContainText('Chat');
  await expect(admin.locator('.composer button[type=submit]')).toHaveText('Send chat');
  await admin.getByRole('textbox', { name: 'Message' }).fill('Yes! Shipping to Canada takes 5-7 days.');
  await admin.locator('.composer button[type=submit]').click();
  await expect(w.locator('.m.agent')).toContainText('Shipping to Canada takes 5-7 days.', { timeout: 10000 });
  await expect(w.locator('.m.agent .who')).toHaveText('Gil');
  await shop.screenshot({ path: 'test-results/live-chat-shop.png' });

  // shopper follows up; it lands in the same ticket
  await w.getByRole('textbox', { name: 'Type a message' }).fill('Perfect, thank you!');
  await w.getByRole('button', { name: 'Send' }).click();
  await expect(admin.locator('.timeline')).toContainText('Perfect, thank you!', { timeout: 10000 });
  expect(errors).toEqual([]);
});
