/**
 * Deployment-smoke Playwright config (#1047 follow-up).
 *
 * Tiny runner that targets only `signed-in-routes-smoke.spec.ts`. It expects
 * `BASE_URL` to point at the deployed tree under test
 * (https://maximum-trainer.github.io/virtualrow/app/ or .../dev/), or at a
 * local preview; it never starts a web server of its own. The idea is to run
 * this against production after a deploy to prove the signed-in path lives.
 */

import { defineConfig } from '@playwright/test';

const EXECUTABLE_PATH = process.env.CHROMIUM_PATH;

export default defineConfig({
  testDir: './tests',
  testMatch: 'signed-in-routes-smoke.spec.ts',
  timeout: 60_000,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report-smoke', open: 'never' }]],
  projects: [{ name: 'default', use: { viewport: { width: 1280, height: 720 } } }],
  use: {
    baseURL: process.env.BASE_URL,
    headless: true,
    actionTimeout: 15_000,
    launchOptions: {
      ...(EXECUTABLE_PATH ? { executablePath: EXECUTABLE_PATH } : {}),
      args: [
        '--enable-unsafe-webgl',
        '--use-gl=swiftshader',
        '--enable-unsafe-swiftshader',
        '--no-sandbox',
        '--disable-dev-shm-usage',
      ],
    },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
