import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './test/browser',
  fullyParallel: false,
  use: { baseURL: 'http://localhost:8787', channel: 'chrome', headless: true },
  webServer: { command: 'node scripts/serve.mjs', url: 'http://localhost:8787', reuseExistingServer: !process.env.CI },
});
