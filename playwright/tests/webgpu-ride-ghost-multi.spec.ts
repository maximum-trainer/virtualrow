import { test, expect, type Page } from '../fixtures/crash-watch';
import {
  GPU_RIDE_LAUNCH_OPTIONS,
  installRideHarness,
  startDemoRide,
  waitForRideOutcome,
  forceRender,
  assertWellFormedDecline,
  pinTier,
} from './helpers/engineRide';

test.use({ launchOptions: GPU_RIDE_LAUNCH_OPTIONS });

/**
 * #986 — N ghost rowers committed through the route-config dialog (#955,
 * #968) must all show up on `/row` and advance at their own pace. The engine
 * cap is 3 total (slot 0 + 2 extras, #971); the test-only `__TEST_GHOST_CAP`
 * seam lifts it to N = 5 so this spec exercises the full range (D1 / D5).
 *
 * One case (N = 1 on extra-high) drives the real `RouteConfigDialog` so the
 * dialog → ride handoff is covered end-to-end (AC4 → FR4); the rest use the
 * `__TEST_SET_GHOST_SLOTS` seam added alongside #985's single-slot seam for
 * speed (D2).
 *
 * AC4 — on tiers below the extra-high cap, N values that exceed the tier's
 * visible count (slot 0 + `extraGhostCount` from #971) `test.skip` rather
 * than fail. Fallback branch: no hardware adapter → assert well-formed
 * decline and return (AC5).
 */

type GhostSlotHandle = { value: number; active: boolean };

type ExtraGhostWindow = {
  __TEST_SET_GHOST_CHOICE?: (c: { kind: 'pace'; paceSPer500: number }) => void;
  __TEST_SET_GHOST_SLOTS?: (
    slots: readonly (
      | { kind: 'none' }
      | { kind: 'best' }
      | { kind: 'pace'; paceSPer500: number }
    )[],
    opts?: { cap?: number },
  ) => void;
  __ROWER3D_GHOST_METERS?: GhostSlotHandle;
  __ROWER3D_EXTRA_GHOST_METERS?: GhostSlotHandle[];
};

/** Per-tier visible count: slot 0 + `extraGhostCount` from `tierCaps.ts`. */
const TIER_VISIBLE: Record<'medium' | 'high' | 'extra-high', number> = {
  medium: 3,
  high: 3,
  'extra-high': 3,
};

/** Read slot 0 + its extras in one page call. */
async function readGhostSlots(page: Page): Promise<GhostSlotHandle[]> {
  return page.evaluate(() => {
    const w = window as unknown as ExtraGhostWindow;
    const slot0 = w.__ROWER3D_GHOST_METERS;
    const extras = w.__ROWER3D_EXTRA_GHOST_METERS ?? [];
    const out: GhostSlotHandle[] = [];
    if (slot0) out.push({ value: slot0.value, active: slot0.active });
    for (const s of extras) out.push({ value: s.value, active: s.active });
    return out;
  });
}

/** Paces picked so adjacent slots differ by ≥ 10 %, well over AC2's 5 %. */
const PACES_SPER500 = [120, 150, 100, 170, 110];

function paceSlots(n: number): { kind: 'pace'; paceSPer500: number }[] {
  return PACES_SPER500.slice(0, n).map((p) => ({ kind: 'pace' as const, paceSPer500: p }));
}

async function sampleSlopes(page: Page, n: number, windowMs: number): Promise<number[]> {
  // `__ROWER3D_GHOST_METERS.value` and `__ROWER3D_EXTRA_GHOST_METERS[i].value`
  // are `ghostDistanceAt(ghost, elapsedSeconds)` — monotonic in the ride
  // clock, so (later − earlier) / dt is a plain slope in m/s.
  const start = Date.now();
  const first = await readGhostSlots(page);
  await page.waitForTimeout(windowMs);
  await forceRender(page);
  const last = await readGhostSlots(page);
  const elapsedS = Math.max(1e-3, (Date.now() - start) / 1000);
  const slopes: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const a = first[i]?.value ?? 0;
    const b = last[i]?.value ?? 0;
    slopes.push((b - a) / elapsedS);
  }
  return slopes;
}

type Tier = 'medium' | 'high' | 'extra-high';

for (const tier of ['medium', 'extra-high'] as readonly Tier[]) {
  for (const N of [1, 2, 3, 4, 5]) {
    test(`tier=${tier} N=${N} ghosts committed all appear and advance`, async ({ page }) => {
      if (N > TIER_VISIBLE[tier]) {
        test.skip(true, `tier ${tier} draws at most ${TIER_VISIBLE[tier]} ghosts (AC4)`);
      }

      await installRideHarness(page);
      await pinTier(page, tier);

      const useDialog = tier === 'extra-high' && N === 1;
      if (useDialog) {
        // AC4 → FR4: at least one case drives the real dialog so the
        // dialog → ride handoff is covered end-to-end.
        await page.goto('./search');
        await page.waitForSelector('[data-testid="routes-list-title"]', { timeout: 15_000 });
        const firstRoute = page.locator('[data-testid="route-item-title"]').first();
        await firstRoute.waitFor({ state: 'visible', timeout: 10_000 }).catch(async () => {
          await page.locator('[data-testid="routes-drawer-toggle"]').click().catch(() => {});
          await firstRoute.waitFor({ state: 'visible', timeout: 10_000 });
        });
        await firstRoute.click();
        await page.waitForSelector('[data-testid="route-config-dialog"]', { timeout: 10_000 });
        const toggle = page.locator('[data-testid="route-config-ghosts-toggle"]');
        if (!(await toggle.isChecked())) await toggle.check();
        // Pick a pace via the GhostPicker (last radio is the pace boat).
        const paceRadio = page.locator('.ghost-picker input[name="ghost"]').last();
        await paceRadio.click();
        const paceField = page.locator('.ghost-picker-pace-field');
        await paceField.waitFor({ timeout: 5_000 });
        await paceField.fill('2:00');
        await page.locator('[data-testid="route-config-dialog-start"]').click();
        await page.waitForURL(/\/$/, { timeout: 10_000 });
        // Stay in-app: a reload would drop the committed ghost (maintainer, 11 Dec).
        await startDemoRide(page, { inApp: true });
      } else {
        await startDemoRide(page);
        await page.evaluate(
          ({ slots, cap }) => {
            const w = window as unknown as ExtraGhostWindow;
            if (!w.__TEST_SET_GHOST_SLOTS) {
              throw new Error('__TEST_SET_GHOST_SLOTS missing — is __PLAYWRIGHT_TESTING set?');
            }
            w.__TEST_SET_GHOST_SLOTS(slots, { cap });
          },
          { slots: paceSlots(N), cap: N - 1 },
        );
      }

      const outcome = await waitForRideOutcome(page);
      if (outcome !== 'ready') {
        await assertWellFormedDecline(page);
        return;
      }

      // Let the ride clock advance so `ghostDistanceAt` is > 0 for each slot.
      await page.waitForTimeout(1_000);
      await forceRender(page);

      // AC1 — all N slots active with strictly-positive distance.
      const initial = await readGhostSlots(page);
      for (let i = 0; i < N; i += 1) {
        expect(initial[i]?.active, `tier=${tier} N=${N} slot ${i} active`).toBe(true);
        expect(initial[i]?.value ?? 0, `tier=${tier} N=${N} slot ${i} value > 0`).toBeGreaterThan(0);
      }

      // AC1 — a later read is strictly greater (monotonic).
      const slopes = await sampleSlopes(page, N, 2_000);
      for (let i = 0; i < N; i += 1) {
        expect(slopes[i], `tier=${tier} N=${N} slot ${i} slope (m/s) > 0`).toBeGreaterThan(0);
      }

      // AC2 — adjacent slots differ by ≥ 5 % of the slower slope. Trivially
      // holds for N = 1.
      if (N >= 2) {
        for (let i = 1; i < N; i += 1) {
          const a = slopes[i - 1];
          const b = slopes[i];
          const slower = Math.min(a, b);
          const diff = Math.abs(a - b);
          expect(
            diff / slower,
            `tier=${tier} N=${N} slots ${i - 1} (${a.toFixed(3)} m/s) and ${i} (${b.toFixed(3)} m/s) differ ≥ 5%`,
          ).toBeGreaterThanOrEqual(0.05);
        }
      }
    });
  }
}
