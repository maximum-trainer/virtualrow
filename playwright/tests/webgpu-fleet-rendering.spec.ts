import { test, expect, type Page } from '../fixtures/crash-watch';
import {
  GPU_RIDE_LAUNCH_OPTIONS,
  installRideHarness,
  pinTier,
  startDemoRide,
  waitForRideOutcome,
  forceRender,
  assertWellFormedDecline,
} from './helpers/engineRide';

test.use({ launchOptions: GPU_RIDE_LAUNCH_OPTIONS });

/**
 * #713 / #577 AC8 — the fleet rows real sculls, each member in its own kit,
 * on its own beat.
 *
 * At extra-high the pack draws the scull GLB (not the placeholder), every
 * member wears a kit drawn from its seed whose top is not the player's,
 * strokes are golden-ratio steps by member index, and the same route shows
 * the same pack on a second load.
 *
 * GPU runner only; without a hardware adapter the engine declines and the
 * spec asserts the fallback instead.
 */

type Member = {
  crew: 'male' | 'female';
  hullColor: number[];
  strokeOffset: number;
  index: number;
  kit: { top: number[]; hairstyle: string; hat: string };
  fade: number;
};
type W = Window & { __ROWER3D_FLEET?: { model: string; members: Member[] } };

const PHI = (1 + Math.sqrt(5)) / 2;
const frac = (x: number) => x - Math.floor(x);
// The default kit's navy unisuit top (#1E3A5F), linear-ish rgb as the engine holds it.
const PLAYER_TOP = [0x1e / 255, 0x3a / 255, 0x5f / 255];

const fleetAt = async (page: Page): Promise<W['__ROWER3D_FLEET'] | null> => {
  await installRideHarness(page);
  await pinTier(page, 'extra-high');
  await startDemoRide(page);
  if ((await waitForRideOutcome(page, 45_000)) !== 'ready') {
    await assertWellFormedDecline(page);
    return null;
  }
  for (let i = 0; i < 4; i += 1) await forceRender(page);
  return (await page.evaluate(() => {
    const f = (window as W).__ROWER3D_FLEET;
    return f ? JSON.parse(JSON.stringify(f)) : null;
  })) as W['__ROWER3D_FLEET'] | null;
};

test('extra-high: each fleet member rows the scull in its own kit, on its own beat (#713 AC8)', async ({ page }) => {
  test.slow();
  const fleet = await fleetAt(page);
  if (!fleet) return;
  expect(fleet.model).toBe('scull');
  expect(fleet.members.length).toBeGreaterThan(0);
  for (const m of fleet.members) {
    expect(['male', 'female']).toContain(m.crew);
    expect(m.strokeOffset).toBeCloseTo(frac(m.index * PHI), 6);
    const d = Math.hypot(m.kit.top[0] - PLAYER_TOP[0], m.kit.top[1] - PLAYER_TOP[1], m.kit.top[2] - PLAYER_TOP[2]);
    expect(d, `member ${m.index} does not wear the player's top`).toBeGreaterThan(0.05);
  }
  // Same route, same pack.
  const again = await fleetAt(page);
  if (!again) return;
  const key = (f: NonNullable<W['__ROWER3D_FLEET']>) =>
    f.members
      .map((m) => `${m.index}:${m.crew}:${m.kit.top.map((v) => v.toFixed(3)).join()}:${m.kit.hairstyle}:${m.kit.hat}`)
      .sort()
      .join('|');
  expect(key(again)).toBe(key(fleet));
});
