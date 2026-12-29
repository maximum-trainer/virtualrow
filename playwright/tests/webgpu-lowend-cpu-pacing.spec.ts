import { test, expect } from '../fixtures/crash-watch';
import {
  GPU_RIDE_LAUNCH_OPTIONS,
  assertWellFormedDecline,
  installRideHarness,
  pinTier,
  startDemoRide,
  waitForRideOutcome,
} from './helpers/engineRide';
import { CPU_BUDGET_BY_TIER } from '../../src/lib/renderer/renderBudget';

test.use({ launchOptions: GPU_RIDE_LAUNCH_OPTIONS });

/**
 * #1149 FR1-FR3 — 60 s row at tier `low` under 4× CDP CPU throttling.
 *
 * Mirrors `webgpu-frame-pacing.spec.ts`, swapping in the CPU-side budget:
 *   - p95 `cpuMs` ≤ CPU_BUDGET_BY_TIER.low.p95CpuMs (12 ms), taken as the
 *     median of RUNS rows (maintainer, 12-12: one row's p95 swung 11-19 ms on the
 *     laptop with the same build, more than its distance from the budget),
 *   - no frame over 50 ms after the settle, in any row,
 *   - no main-thread long task > 100 ms after the settle, in any row
 *     (maintainer, 12-12: scene build before the ride is ready is not counted).
 *
 * The harness's test mode does not free-run the render loop, so we tick
 * `__ROWER3D_FORCE_RENDER` on every rAF (same trick the frame-pacing spec
 * uses). GPU runner only; without a hardware adapter the engine declines
 * and the spec asserts the fallback.
 */

const ROW_MS = 60_000;
const SETTLE_MS = 5_000;
const RUNS = 3;
const BUDGET = CPU_BUDGET_BY_TIER.low;

type FrameStats = { frame: number; dtMs: number; cpuMs: number };
type LongTask = { duration: number; startTime: number };
type W = Window & {
  __ROWER3D_FORCE_RENDER?: () => void;
  __ROWER3D_FRAME_STATS?: FrameStats;
  __LONGEST_TASK_MS?: number;
  __LONG_TASK_OBSERVER?: PerformanceObserver;
};

test('CPU-side pacing holds at the low tier under 4x CPU throttling', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000 * RUNS);
  await installRideHarness(page);
  await pinTier(page, 'low');

  // Throttle the CPU through CDP before we navigate so the boot pays the
  // same main-thread cost a budget laptop would.
  const context = browser.contexts()[0] ?? (await browser.newContext());
  const client = await context.newCDPSession(page);
  await client.send('Emulation.setCPUThrottlingRate', { rate: 4 });

  const rowOnce = async () => {
    await startDemoRide(page);

    if ((await waitForRideOutcome(page, 60_000)) !== 'ready') {
      await assertWellFormedDecline(page);
      return 'declined' as const;
    }

    // The long-task observer starts once the ride is ready; the row resets the
    // longest task at the end of the settle, so scene build is not counted.
    await page.evaluate(() => {
      const w = window as W;
      w.__LONGEST_TASK_MS = 0;
      try {
        const obs = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const task = entry as unknown as LongTask;
            if (task.duration > (w.__LONGEST_TASK_MS ?? 0)) {
              w.__LONGEST_TASK_MS = task.duration;
            }
          }
        });
        obs.observe({ type: 'longtask', buffered: false });
        w.__LONG_TASK_OBSERVER = obs;
      } catch {
        /* longtask not supported; left as 0 and the assertion skips it */
      }
    });


    const result = await page.evaluate(
      ({ rowMs, settleMs }) =>
        new Promise<{
          frames: number;
          settleFrames: number;
          slow: number[];
          p95: number;
          maxCpuMs: number;
          longestTask: number;
        }>((resolve) => {
          const w = window as W;
          const cpus: number[] = [];
          const slow: number[] = [];
          let frames = 0;
          let settleFrames = 0;
          let lastFrame = -1;
          const t0 = performance.now();
          const tick = (now: number) => {
            w.__ROWER3D_FORCE_RENDER?.();
            const stats = w.__ROWER3D_FRAME_STATS;
            if (stats && stats.frame !== lastFrame) {
              lastFrame = stats.frame;
              frames += 1;
              const elapsed = now - t0;
              if (elapsed < settleMs) {
                settleFrames += 1;
              } else {
                if (cpus.length === 0) w.__LONGEST_TASK_MS = 0;
                cpus.push(stats.cpuMs);
                if (stats.cpuMs > 50) slow.push(stats.cpuMs);
              }
            }
            if (now - t0 < rowMs) {
              requestAnimationFrame(tick);
            } else {
              const sorted = [...cpus].sort((a, b) => a - b);
              const p95 =
                sorted.length === 0
                  ? 0
                  : sorted[Math.floor(sorted.length * 0.95)] ?? 0;
              const maxCpuMs = sorted.at(-1) ?? 0;
              resolve({
                frames,
                settleFrames,
                slow,
                p95,
                maxCpuMs,
                longestTask: w.__LONGEST_TASK_MS ?? 0,
              });
            }
          };
          requestAnimationFrame(tick);
        }),
      { rowMs: ROW_MS, settleMs: SETTLE_MS },
    );
    return result;
  };

  const results: Exclude<Awaited<ReturnType<typeof rowOnce>>, 'declined'>[] = [];
  for (let run = 0; run < RUNS; run += 1) {
    const r = await rowOnce();
    if (r === 'declined') return;
    results.push(r);
  }

  // Clear the throttle before any teardown assertion so screenshots on
  // failure aren't themselves slower than they'd naturally be.
  await client.send('Emulation.setCPUThrottlingRate', { rate: 1 });

  results.forEach((result, run) => {
    expect(
      result.frames,
      `low-end run ${run + 1}: fewer than 60 frames landed after ${ROW_MS} ms — the engine likely stopped`,
    ).toBeGreaterThan(60);

    expect(
      result.slow,
      `low-end run ${run + 1}: frames over ${BUDGET.maxFrameMs} ms after the settle`,
    ).toEqual([]);

    if (result.longestTask > 0) {
      expect(
        result.longestTask,
        `low-end run ${run + 1}: longest main-thread task after the settle`,
      ).toBeLessThanOrEqual(BUDGET.maxLongTaskMs);
    }
  });

  const p95s = results.map((r) => r.p95).sort((x, y) => x - y);
  const medianP95 = p95s[Math.floor(p95s.length / 2)] ?? 0;
  expect(
    medianP95,
    `low-end median p95 cpuMs over budget (runs: ${p95s.map((v) => v.toFixed(1)).join(', ')})`,
  ).toBeLessThanOrEqual(BUDGET.p95CpuMs);
});
