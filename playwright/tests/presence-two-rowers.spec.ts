// #1424 (RR-26) FR4 — two rowers on one route see each other, with no Worker:
// two tabs of one browser share the local presence room
// (`window.__TEST_LOCAL_PRESENCE`), both row the demo with the PM5 simulator,
// and the real path runs end to end: publisher → port → socket → room →
// roster → the scene's remote fleet.
//
//   - each tab draws one remote boat within 2 s, within 3 m of where the other
//     tab's boat is on the route;
//   - closing one tab takes its boat out of the other within 2 s.
//
// Tabs, not browser contexts: a BroadcastChannel only reaches pages of one
// browser profile, and that is the local room's transport. The name on the
// chip joins the checks with RR-21 (#1419), which puts names on the wire.
//
// A GPU check: boats are only placed when the engine runs, so without a
// hardware WebGPU adapter the spec skips (CI); run it on the laptop with
//   PW_LOCAL_CHROME=<chrome.exe> VISUAL_HEADFUL=1 npx playwright test \
//     --config=playwright/playwright.config.ts --project=default presence-two-rowers
import { test, expect, type Page } from '../fixtures/crash-watch';
import { forceRender, installRideHarness, pinGpuGovernor, pinTier, startDemoRide, waitForRideOutcome } from './helpers/engineRide';

test.use({
  headless: process.env['VISUAL_HEADFUL'] === '1' ? false : undefined,
  launchOptions: {
    ...(process.env['PW_LOCAL_CHROME'] ? { executablePath: process.env['PW_LOCAL_CHROME'] } : {}),
    // Vulkan/ANGLE only on Linux: Windows has no Vulkan ICD and Dawn ignores ANGLE.
    args: [
      '--enable-unsafe-webgpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      // Two tabs row at once: keep the background one drawing.
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      ...(process.platform === 'linux' ? ['--enable-features=Vulkan', '--use-angle=vulkan'] : []),
    ],
  },
});

interface Fleet {
  members: { id: string; distanceMeters: number }[];
}

const prepare = async (page: Page): Promise<void> => {
  await installRideHarness(page);
  await pinGpuGovernor(page);
  await pinTier(page, 'medium');
  await page.addInitScript(() => {
    (window as unknown as { __TEST_LOCAL_PRESENCE?: boolean }).__TEST_LOCAL_PRESENCE = true;
    localStorage.setItem('virtualrow:presence-opt-in', 'true');
  });
};

/** Draw a frame (publishing this tab's position) and read what it drew. */
const look = (page: Page) =>
  forceRender(page).then(() =>
    page.evaluate(() => {
      const w = window as unknown as {
        __ROWER3D_REMOTE_FLEET?: Fleet;
        __ROWER3D_BOAT?: { distanceMeters: number };
      };
      return {
        own: w.__ROWER3D_BOAT?.distanceMeters ?? null,
        remote: (w.__ROWER3D_REMOTE_FLEET?.members ?? []).map((m) => m.distanceMeters),
      };
    }),
  );

/** Keep both tabs drawing (so both publish) while `check` polls. */
const pump = (pages: readonly Page[]) => {
  let on = true;
  const loop = async () => {
    while (on) {
      await Promise.all(pages.map((p) => (p.isClosed() ? undefined : forceRender(p).catch(() => undefined))));
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const done = loop();
  return () => {
    on = false;
    return done;
  };
};

test('#1424 (RR-26) two tabs on one route each see the other rower, and a closed tab leaves', async ({ context }) => {
  test.setTimeout(180_000);
  const a = await context.newPage();
  const b = await context.newPage();
  await prepare(a);
  await prepare(b);

  await startDemoRide(a);
  test.skip((await waitForRideOutcome(a, 60_000)) !== 'ready', 'needs a hardware WebGPU adapter (laptop GPU check)');
  await startDemoRide(b);
  expect(await waitForRideOutcome(b, 60_000)).toBe('ready');

  const stop = pump([a, b]);
  try {
    // Both rowing: each sees one remote boat within 2 s of the other publishing.
    await expect.poll(async () => (await look(a)).remote.length, { timeout: 10_000, intervals: [100, 250] }).toBe(1);
    await expect.poll(async () => (await look(b)).remote.length, { timeout: 2_000, intervals: [100, 250] }).toBe(1);

    // Where it is drawn is where the other boat is, within 3 m.
    for (let i = 0; i < 5; i += 1) {
      const [sa, sb] = await Promise.all([look(a), look(b)]);
      expect(sa.own, 'tab A boat position').not.toBeNull();
      expect(sb.own, 'tab B boat position').not.toBeNull();
      expect(Math.abs((sa.remote[0] ?? -1e9) - (sb.own ?? 0)), `A draws B at ${sa.remote[0]} m, B is at ${sb.own} m`).toBeLessThanOrEqual(3);
      expect(Math.abs((sb.remote[0] ?? -1e9) - (sa.own ?? 0)), `B draws A at ${sb.remote[0]} m, A is at ${sa.own} m`).toBeLessThanOrEqual(3);
      await a.waitForTimeout(1_000);
    }

    // #1420 (RR-22) FR1 — the HUD counts the other rower, and the list names them.
    await expect(b.getByTestId('live-rowers-tile')).toHaveText(/On this route: 1/, { timeout: 3_000 });
    await b.getByTestId('live-rowers-tile').click();
    await expect(b.getByTestId('live-rowers-row')).toHaveCount(1);

    // Close one tab: its boat leaves the other within 2 s.
    await a.close({ runBeforeUnload: true });
    await expect.poll(async () => (await look(b)).remote.length, { timeout: 2_000, intervals: [100, 250] }).toBe(0);
  } finally {
    await stop();
  }
});

// #1418 (RR-20) — a bot rowing down the route (the 🐛 free-row bots, direction
// "Down the route") is drawn coming toward the rower: its route position falls
// while the rower's rises, and the boats pass each other.
test('#1418 (RR-20) a reverse bot is drawn coming down the route', async ({ page }) => {
  test.setTimeout(150_000);
  await prepare(page);
  await startDemoRide(page);
  test.skip((await waitForRideOutcome(page, 60_000)) !== 'ready', 'needs a hardware WebGPU adapter (laptop GPU check)');
  const stop = pump([page]);
  try {
    // Publish once so the room knows where the rower is; the bot starts there.
    // Far enough out that a bot rowing down at 4 m/s is still short of the
    // start line when the second look comes: from 8.7 m it reached 0 m in
    // ~2 s and read "drawn at 0 then 0 m" (laptop run 8, 15 Dec 2026).
    await expect.poll(async () => (await look(page)).own ?? 0, { timeout: 40_000 }).toBeGreaterThan(30);
    await page.evaluate(() => (document.querySelector('.btn-debug-toggle') as HTMLElement | null)?.click());
    await page.locator('.multiplayer-simulator-container .simulator-header').click();
    await page.getByTestId('presence-sim-count').fill('1');
    await page.getByTestId('presence-sim-spread').fill('0');
    await page.getByTestId('presence-sim-speed').fill('4');
    await page.getByTestId('presence-sim-direction').selectOption('down');
    await page.getByTestId('presence-sim-start').click();
    await page.evaluate(() => (document.querySelector('.debug-close-btn') as HTMLElement | null)?.click());
    await expect.poll(async () => (await look(page)).remote.length, { timeout: 5_000 }).toBe(1);
    const first = await look(page);
    await page.waitForTimeout(3_000);
    const later = await look(page);
    expect(later.remote[0]!, `bot drawn at ${first.remote[0]} then ${later.remote[0]} m`).toBeLessThan(first.remote[0]!);
    expect(later.own!).toBeGreaterThanOrEqual(first.own!);
  } finally {
    await stop();
  }
});
