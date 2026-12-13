import { defineConfig } from '@playwright/test';

/**
 * #1149 FR1 — the `low-end` Playwright config.
 *
 * Narrow companion to {@link ./playwright.config.ts}. It only runs the
 * low-end CPU specs (`webgpu-lowend-*.spec.ts` and `webgpu-degraded-*.spec.ts`)
 * and ships with:
 *   - a `low-end` project at a 1280×800 viewport,
 *   - a per-test CDP hook that sets `Emulation.setCPUThrottlingRate: 4`
 *     before the row starts, so the engine's main thread runs at the speed
 *     of a budget laptop,
 *   - the same GPU launch options as the frame-pacing spec (real WebGPU,
 *     Vulkan backend), so the low-end suite only executes on the GPU runner.
 *
 * Does NOT start its own webServer: the normal e2e job already builds the
 * app and serves it, and the low-end job runs with `BASE_URL` pointing at
 * that server (see `next-branch-ci.yml` and `ENVIRONMENT.md`).
 */
export default defineConfig({
  testDir: './tests',
  testMatch: [
    '**/webgpu-lowend-*.spec.ts',
    '**/webgpu-degraded-*.spec.ts',
  ],
  timeout: 240_000,
  retries: 1,
  workers: 1,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report-lowend', open: 'never' }]],
  projects: [
    {
      name: 'low-end',
      use: {
        viewport: { width: 1280, height: 800 },
      },
    },
  ],
  use: {
    baseURL: process.env.BASE_URL || 'http://localhost:5173/virtualrow/app/',
    headless: true,
    actionTimeout: 10_000,
    launchOptions: {
      ...(process.env.PW_LOCAL_CHROME ? { executablePath: process.env.PW_LOCAL_CHROME } : {}),
      args: [
        '--enable-unsafe-webgpu',
        '--enable-features=Vulkan',
        '--no-sandbox',
        '--disable-dev-shm-usage',
        // Laptop free-running switches, see EXTRA_CHROME_ARGS in engineRide.ts.
        ...(process.env.PW_EXTRA_CHROME_ARGS ?? '').split(/\s+/).filter((a) => a.length > 0),
      ],
    },
    screenshot: 'only-on-failure',
    video: 'on-first-retry',
    trace: 'on-first-retry',
  },
});
