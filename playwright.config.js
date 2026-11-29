import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'test/e2e',
  timeout: 30000,
  use: { baseURL: 'http://localhost:4321', launchOptions: { executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome' } },
  webServer: { command: 'node test/e2e/server.js', url: 'http://localhost:4321/healthz', reuseExistingServer: false, timeout: 20000 },
});
