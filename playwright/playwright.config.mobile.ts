import { defineConfig, devices } from '@playwright/test';

/**
 * Mobile-browser parity Playwright configuration (issue #1045).
 *
 * Emulates four device profiles — Android Chrome phone + tablet, and iOS
 * Safari phone + tablet — through Playwright's `devices` descriptors. The
 * iOS profiles run on WebKit (Playwright's embedded Safari engine on
 * Linux), the Android profiles run on Chromium with the Pixel UA and
 * touch surface. Each profile runs portrait and landscape.
 *
 * Only `mobile-parity.spec.ts` and `training-plans-mobile.spec.ts` (#1674)
 * run through this config: the rest of the
 * suite is desktop-shaped (1280×720) and would pointlessly re-run under
 * eight mobile projects.
 *
 * WebGPU is expected to be unavailable in all four emulated profiles — the
 * engine declines software adapters, and WebKit here runs through
 * SwiftShader too. The parity spec therefore asserts the graceful
 * `renderer-unavailable` path, matching Mobile Safari on iOS versions that
 * do not yet ship WebGPU. The parity matrix doc records the live-engine
 * gap for the real-device follow-up pass.
 */
const MOBILE_SPEC = ['**/mobile-parity.spec.ts', '**/training-plans-mobile.spec.ts'];

export default defineConfig({
  testDir: './tests',
  testMatch: MOBILE_SPEC,
  // 90s per test: emulated cold navigations on WebKit are slower than Chromium.
  timeout: 90_000,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  projects: [
    {
      name: 'android-phone-portrait',
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'android-phone-landscape',
      use: {
        ...devices['Pixel 7'],
        viewport: { width: devices['Pixel 7'].viewport.height, height: devices['Pixel 7'].viewport.width },
      },
    },
    {
      name: 'android-tablet-portrait',
      use: { ...devices['Galaxy Tab S4'] },
    },
    {
      name: 'android-tablet-landscape',
      use: { ...devices['Galaxy Tab S4 landscape'] },
    },
    {
      name: 'ios-phone-portrait',
      use: { ...devices['iPhone 14'] },
    },
    {
      name: 'ios-phone-landscape',
      use: { ...devices['iPhone 14 landscape'] },
    },
    {
      name: 'ios-tablet-portrait',
      use: { ...devices['iPad Pro 11'] },
    },
    {
      name: 'ios-tablet-landscape',
      use: { ...devices['iPad Pro 11 landscape'] },
    },
  ],
  use: {
    baseURL: process.env.BASE_URL || 'http://localhost:5173/virtualrow/app/',
    actionTimeout: 10_000,
    screenshot: 'only-on-failure',
    video: 'on-first-retry',
    trace: 'on-first-retry',
  },
  webServer: process.env.BASE_URL
    ? undefined
    : {
        command:
          // #1764 FR0.3: E2E_PREBUILT=1 serves the CI `build` job's output.
          (process.env['E2E_PREBUILT'] === '1' ? '' : 'npm run build -- --base=/virtualrow/app/ && ') +
          'npm run preview -- --base=/virtualrow/app/ --port 5173 --strictPort',
        url: 'http://localhost:5173/virtualrow/app/',
        reuseExistingServer: false,
        timeout: 360_000,
        stdout: 'pipe',
      },
});
