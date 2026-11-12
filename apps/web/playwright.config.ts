import { defineConfig, devices } from '@playwright/test';

/**
 * Phase-2 end-to-end suite.
 *
 * Both servers are started automatically unless they are already running, so
 * `pnpm test:e2e` works from a clean checkout once the stack is provisioned.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:3100',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node dist/main.js',
      url: 'http://localhost:4000/health',
      cwd: '../api',
      // The browser suite runs the web app on :3100, so the API has to accept it
      // for both CORS and the Socket.IO handshake origin check.
      env: { CORS_ORIGINS: 'http://localhost:3100,http://localhost:3000' },
      reuseExistingServer: true,
      timeout: 120_000,
    },
    {
      command: 'node node_modules/next/dist/bin/next start -p 3100',
      url: 'http://localhost:3100/login',
      cwd: '.',
      reuseExistingServer: true,
      timeout: 120_000,
    },
  ],
});
