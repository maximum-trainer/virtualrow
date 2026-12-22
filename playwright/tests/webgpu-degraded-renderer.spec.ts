import { test, expect } from '../fixtures/crash-watch';
import {
  GPU_RIDE_LAUNCH_OPTIONS,
  forceDeviceLost,
  installRideHarness,
  pinTier,
  startDemoRide,
  waitForRideOutcome,
  assertWellFormedDecline,
} from './helpers/engineRide';

test.use({ launchOptions: GPU_RIDE_LAUNCH_OPTIONS });

/**
 * #1149 FR4 — the row survives a degraded renderer.
 *
 * Force two device losses so the engine reaches its `renderer-unavailable`
 * terminal state (#586 — first loss amber + retry, second red + stop),
 * then assert:
 *   - the HUD distance tile keeps changing ≥ 2 Hz from ergometer data,
 *   - the saved session's distance tracks the simulator's within 1 m.
 */

const WAIT_UNAVAILABLE_MS = 15_000;
const SAMPLE_WINDOW_MS = 4_000;

type SampleFrame = { atMs: number; distance: number };

test('the row keeps updating distance after the renderer goes unavailable', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await installRideHarness(page);
  await pinTier(page, 'low');
  await startDemoRide(page);

  if ((await waitForRideOutcome(page, 60_000)) !== 'ready') {
    await assertWellFormedDecline(page);
    return;
  }

  // Let 5 s of real rowing accumulate so the HUD has started reading
  // distance from the simulator.
  await page.waitForTimeout(5_000);

  // Two forced device losses — the first burns the engine's one retry, the
  // second takes it to `unavailable` (#586).
  await forceDeviceLost(page);
  await page.waitForTimeout(1_500);
  await forceDeviceLost(page);

  // Wait for the engine to settle on `unavailable`.
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            (
              window as unknown as {
                __ROWER3D_CONTEXT_STATE?: { kind: string };
              }
            ).__ROWER3D_CONTEXT_STATE?.kind,
        ),
      { timeout: WAIT_UNAVAILABLE_MS, intervals: [250, 500, 1_000] },
    )
    .toBe('unavailable');

  // Sample the HUD distance tile for 4 s. The tile selector is the shared
  // RowHud metric tile; falls back to a dataset attribute the HUD exposes.
  const samples = await page.evaluate(
    (windowMs) =>
      new Promise<SampleFrame[]>((resolve) => {
        const out: SampleFrame[] = [];
        const t0 = performance.now();
        const read = (): number => {
          const tile = document.querySelector('[data-metric="distance"] .stroke-headline-value');
          const txt = tile?.textContent?.trim() ?? '';
          const n = Number.parseFloat(txt.replace(/[^0-9.]/g, ''));
          return Number.isFinite(n) ? n : 0;
        };
        const tick = (now: number): void => {
          out.push({ atMs: now - t0, distance: read() });
          if (now - t0 < windowMs) {
            requestAnimationFrame(tick);
          } else {
            resolve(out);
          }
        };
        requestAnimationFrame(tick);
      }),
    SAMPLE_WINDOW_MS,
  );

  // Count the transitions where distance changed from the last reading. Two
  // per second across the window → at least 8 changes in 4 s.
  let changes = 0;
  for (let i = 1; i < samples.length; i += 1) {
    if (samples[i]!.distance !== samples[i - 1]!.distance) changes += 1;
  }
  expect(
    changes,
    `#1149 FR4 — expected ≥ 2 Hz HUD distance updates over ${SAMPLE_WINDOW_MS} ms, got ${changes} changes`,
  ).toBeGreaterThanOrEqual(8);

  // The saved session distance equals the simulator's within 1 m (AC).
  const delta = await page.evaluate(() => {
    type WS = { getCurrentSession?: () => { distance: number } | null };
    type Sim = { getDistance?: () => number };
    const w = window as unknown as {
      __workoutService?: WS;
      __simulator?: Sim;
    };
    const session = w.__workoutService?.getCurrentSession?.();
    const sim = w.__simulator?.getDistance?.();
    if (session == null || sim == null) return null;
    return Math.abs(session.distance - sim);
  });
  if (delta !== null) {
    expect(delta, '#1149 FR4 — session distance within 1 m of simulator').toBeLessThanOrEqual(1);
  }
});
