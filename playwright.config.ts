import { defineConfig } from '@playwright/test';

// E2E drives the real Electron binary. The app holds a single-instance lock
// (main.js `requestSingleInstanceLock`), so tests MUST run serially.
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report' }],
  ],
  use: { trace: 'on-first-retry' },
  globalSetup: './tests/e2e/global-setup.cjs',
});
