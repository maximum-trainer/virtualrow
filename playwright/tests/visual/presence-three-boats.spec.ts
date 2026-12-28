// #438 AC3 (FR4) — a ride-canvas baseline with one local and two remote
// boats, seen from the high camera: the remote boats are drawn distinct from the local one and lie
// along the route, as the boat beside them does.
//
// Free-row presence through the browser's local room (`__TEST_LOCAL_PRESENCE`,
// #1424), with two still bots (speed 0) from the 🐛 simulator placed where
// the rower is. The rower's pose and place are pinned with `__ROWER3D_FREEZE`.
//
// Recorded on the maintainer's laptop (maintainer, 16 Dec 2026: the GPU runner re-records it
// from 1 Jan). Without a hardware WebGPU adapter it skips.
//   PW_LOCAL_CHROME=<chrome.exe> VISUAL_HEADFUL=1 npx playwright test \
//     --config=playwright/playwright.config.visual.ts presence-three-boats [--update-snapshots]
import { test, expect, type Page } from '../../fixtures/crash-watch';
import { forceRender, installRideHarness, pinGpuGovernor, pinTier, startDemoRide, waitForRideOutcome } from '../helpers/engineRide';

test.use({
  channel: 'chrome',
  headless: process.env.VISUAL_HEADFUL === '1' ? false : undefined,
  launchOptions: {
    ...(process.env.PW_LOCAL_CHROME ? { executablePath: process.env.PW_LOCAL_CHROME } : {}),
    args: [
      '--enable-unsafe-webgpu',
      ...(process.platform === 'linux' ? ['--enable-features=Vulkan', '--use-angle=vulkan'] : []),
      '--no-sandbox',
      '--disable-dev-shm-usage',
    ],
  },
  viewport: null,
});

const FREEZE = { progress: 0.31, time: 12.5 } as const;
/** The DOM over the stage: the HUD is a live clock, and the debug button and presence row are chrome. */
const HUD_SELECTORS = [
  '.row-hud-strip',
  '.row-hud-actions',
  '.row-hud-presence-row',
  '.ghost-picker',
  '.route-info-overlay',
  '.race-callout',
  '.btn-debug-toggle',
  '.activity-demo-badge',
  '.activity-map-overlay',
  '.place-caption',
  '.workout-block-panel',
  '.workout-block-card',
  // The name-and-gap tags over the boats: DOM text, not the canvas.
  '.ghost-label',
  '.remote-rower-label',
] as const;
/** Bots further along or behind than this would fall out of the high view. */
const NEAR_METRES = 12;
/**
 * The high view's reach either side of the course line at these distances:
 * the lane -24 m boat sits at the frame's edge on the laptop (16 Dec), so a
 * lane further out would fall out of the shot.
 */
const MAX_LANE_METRES = 24;
const SETTLE_MS = 8_000;

interface Fleet {
  members: { id: string; laneMeters: number; distanceMeters: number }[];
}

const fleet = (page: Page) =>
  forceRender(page).then(() =>
    page.evaluate(() => {
      const w = window as unknown as { __ROWER3D_REMOTE_FLEET?: Fleet; __ROWER3D_BOAT?: { distanceMeters: number } };
      return { own: w.__ROWER3D_BOAT?.distanceMeters ?? null, members: w.__ROWER3D_REMOTE_FLEET?.members ?? [] };
    }),
  );

test('#438 AC3 one local and two remote boats on the ride canvas', async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 1280, height: 720 });
  await installRideHarness(page);
  await pinGpuGovernor(page);
  await pinTier(page, 'medium');
  await page.addInitScript((freeze) => {
    const w = window as unknown as { __ROWER3D_FREEZE?: typeof freeze; __TEST_LOCAL_PRESENCE?: boolean };
    w.__ROWER3D_FREEZE = freeze;
    w.__TEST_LOCAL_PRESENCE = true;
    localStorage.setItem('virtualrow:presence-opt-in', 'true');
    // The high camera frames the lanes either side; chase sees only our own boat.
    localStorage.setItem('virtualrow:camera-view', 'high');
  }, { progress: FREEZE.progress, time: FREEZE.time });

  await startDemoRide(page);
  test.skip((await waitForRideOutcome(page, 60_000)) !== 'ready', 'needs a hardware WebGPU adapter (laptop GPU check)');

  // The rower publishes from the frame loop: draw until the room has a place for it.
  await expect.poll(async () => (await fleet(page)).own ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
  for (let i = 0; i < 10; i += 1) await forceRender(page);

  // Two still bots beside the rower, from the 🐛 free-row simulator.
  await page.evaluate(() => (document.querySelector('.btn-debug-toggle') as HTMLElement | null)?.click());
  await page.locator('.multiplayer-simulator-container .simulator-header').click();
  await page.getByTestId('presence-sim-count').fill('2');
  await page.getByTestId('presence-sim-spread').fill('6');
  await page.getByTestId('presence-sim-speed').fill('0');
  await page.getByTestId('presence-sim-start').click();
  await page.evaluate(() => (document.querySelector('.debug-close-btn') as HTMLElement | null)?.click());

  await expect.poll(async () => (await fleet(page)).members.length, { timeout: 15_000 }).toBe(2);
  const settleStart = Date.now();
  while (Date.now() - settleStart < SETTLE_MS) {
    await forceRender(page);
    await page.waitForTimeout(250);
  }
  // Each remote boat has a lane of its own, off the local boat's (lane 0).
  const { own, members } = await fleet(page);
  test.info().annotations.push({ type: 'fleet', description: JSON.stringify({ own, members }) });
  expect(members).toHaveLength(2);
  for (const m of members) expect(Math.abs(m.distanceMeters - (own ?? 0)), `${m.id} beside the rower`).toBeLessThan(NEAR_METRES);
  for (const m of members) expect(Math.abs(m.laneMeters), `${m.id} lane`).toBeGreaterThan(2);
  for (const m of members) expect(Math.abs(m.laneMeters), `${m.id} lane inside the high view`).toBeLessThanOrEqual(MAX_LANE_METRES);
  expect(members[0]!.laneMeters).not.toBe(members[1]!.laneMeters);

  await page.evaluate((selectors) => {
    const style = document.createElement('style');
    style.textContent = `${selectors.join(',\n')} { display: none !important; }`;
    document.head.appendChild(style);
  }, [...HUD_SELECTORS]);
  await forceRender(page);

  const canvas = page.locator('.rower3d-canvas-container canvas').first();
  await expect(canvas).toHaveAttribute('data-backend', 'webgpu');
  await expect(canvas).toHaveScreenshot('presence-three-boats.png', {
    maxDiffPixelRatio: 0.02,
    threshold: 0.3,
    animations: 'disabled',
    timeout: 30_000,
  });
});
