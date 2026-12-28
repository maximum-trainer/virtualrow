import { test, expect, type Page } from '../fixtures/crash-watch';
import {
  GPU_RIDE_LAUNCH_OPTIONS,
  installRideHarness,
  pinTier,
  selectPaceGhost,
  waitForRideOutcome,
  forceRender,
  assertWellFormedDecline,
} from './helpers/engineRide';

test.use({ launchOptions: GPU_RIDE_LAUNCH_OPTIONS });

/**
 * #728 VP-10 — the race ghost was a pale cyan placeholder hull, nearly
 * invisible over teal water, with no oars, 2.5 m off the player's blades.
 *
 * Scenario: ghost is visible
 *   Given the ghost a few metres ahead in each of the five lighting conditions
 *   Then the ghost silhouette contrast ratio against adjacent water is >= 3
 *
 * Scenario: ghost is the scull, a full lane off, and rows
 *   Then __ROWER3D_GHOST_METERS reports model 'scull', lane <= -7 m, and a cadence
 *
 * Scenario: the marker
 *   Given the ghost more than 30 m ahead
 *   Then the canvas shows a "Ghost N m" marker
 *
 * GPU runner only; on a VM without a hardware adapter the engine declines
 * and the spec asserts the fallback instead. The blade-clearance and the
 * fleet "does not blink" scenarios are covered in fleet.test.ts.
 */

type Rect = { left: number; top: number; right: number; bottom: number };
type Ghost = {
  active: boolean;
  value: number;
  model?: string;
  lane?: number;
  cadenceSpm?: number;
  screenBounds?: Rect | null;
};
type W = Window & {
  __ROWER3D_GHOST_METERS?: Ghost;
  __ROWER3D_BOAT?: { distanceMeters: number };
  __ROWER3D_SET_CONDITIONS?: (c: string) => void;
  __ROWER3D_HIDE_GHOST?: (hidden: boolean) => void;
  __ROWER3D_GHOST_MASK?: (on: boolean) => void;
  __ROWER3D_HOLD_FRAME?: (on: boolean) => void;
};

const startWithGhost = async (page: Page, pace: string): Promise<'ready' | 'fallback'> => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await installRideHarness(page);
  await pinTier(page, 'medium');
  await page.goto('./');
  await page.waitForSelector('.route-map-info-overlay h2', { timeout: 15_000 });
  await selectPaceGhost(page, pace);
  await page.evaluate(() => {
    (document.querySelector('.btn-try-demo') as HTMLButtonElement | null)?.click();
  });
  await page.waitForURL(/\/row(\/)?$/, { timeout: 15_000 });
  return waitForRideOutcome(page, 45_000);
};

/** Metres the ghost leads the rower by (positive = ghost ahead). */
const ghostLead = async (page: Page): Promise<number> => {
  await forceRender(page);
  return page.evaluate(() => {
    const w = window as W;
    return (w.__ROWER3D_GHOST_METERS?.value ?? 0) - (w.__ROWER3D_BOAT?.distanceMeters ?? 0);
  });
};

const srgbToLinear = (c: number): number => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: number[]): number =>
  0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);

/**
 * The pixels inside `box` (CSS px of the canvas), as RGBA bytes. Read from
 * a page screenshot rather than the canvas itself: a 2D `drawImage` of a
 * WebGPU canvas reads back black on Windows Chrome with a real GPU.
 */
const grab = async (page: Page, box: Rect) => {
  const canvas = page.locator('.rower3d-canvas-container canvas').first();
  const at = await canvas.boundingBox();
  if (!at) return null;
  const clip = {
    x: Math.floor(at.x + Math.max(0, box.left)),
    y: Math.floor(at.y + Math.max(0, box.top)),
    width: Math.ceil(Math.min(box.right, at.width) - Math.max(0, box.left)),
    height: Math.ceil(Math.min(box.bottom, at.height) - Math.max(0, box.top)),
  };
  if (clip.width < 4 || clip.height < 4) return null;
  const png = (await page.screenshot({ clip, scale: 'css' })).toString('base64');
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    return { w: c.width, h: c.height, data: Array.from(ctx.getImageData(0, 0, c.width, c.height).data) };
  }, png);
};

/**
 * The ghost's silhouette against the water right behind it. Three frames
 * of the same box (test-mode seams): the ghost drawn flat magenta
 * (`__ROWER3D_GHOST_MASK`) marks exactly its own pixels, not its
 * reflection or shadow on the water; the normal frame gives the ghost's
 * colour there, and the frame without it (`__ROWER3D_HIDE_GHOST`) the
 * water under those same pixels.
 */
const sampleGhost = async (page: Page) => {
  // Hold the ride still so all three frames show the boat in one place,
  // and read its box only once it is held. Two draws after each toggle:
  // the page's composited frame can trail the canvas' last draw by one.
  // Then two animation frames, so the compositor has presented that draw
  // before the page screenshot: without them a slower frame left the mask
  // grab one frame behind (2-90 ghost pixels for ~500, 2026-12-22).
  const settle = async () => {
    await forceRender(page);
    await forceRender(page);
    await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  };
  await page.evaluate(() => (window as W).__ROWER3D_HOLD_FRAME?.(true));
  await settle();
  const box = await page.evaluate(() => (window as W).__ROWER3D_GHOST_METERS?.screenBounds ?? null);
  if (!box) return null;
  const withGhost = await grab(page, box);
  await page.evaluate(() => (window as W).__ROWER3D_GHOST_MASK?.(true));
  await settle();
  const mask = await grab(page, box);
  await page.evaluate(() => (window as W).__ROWER3D_GHOST_MASK?.(false));
  await page.evaluate(() => (window as W).__ROWER3D_HIDE_GHOST?.(true));
  await settle();
  const without = await grab(page, box);
  await page.evaluate(() => (window as W).__ROWER3D_HIDE_GHOST?.(false));
  await page.evaluate(() => (window as W).__ROWER3D_HOLD_FRAME?.(false));
  await forceRender(page);
  if (!withGhost || !mask || !without) return null;
  if (withGhost.data.length !== without.data.length || mask.data.length !== without.data.length) return null;
  // Magenta: red and blue high, green low. A reflection of it in the
  // water is tinted by the water and fails this.
  const { w, h } = mask;
  const isMask = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= w || y >= h) return false;
    const i = (y * w + x) * 4;
    return mask.data[i] > 150 && mask.data[i + 2] > 150 && mask.data[i + 1] < 100;
  };
  // Keep only the mask's interior: a pixel whose neighbours ERODE_PX away
  // are magenta too. The thin oar shafts and the antialiased edges blend
  // with the water in the normal frame and would pull the ghost's colour
  // towards it.
  const ERODE_PX = 2;
  const ghostPx: number[][] = [];
  const waterPx: number[][] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!isMask(x, y)) continue;
      if (!(isMask(x - ERODE_PX, y) && isMask(x + ERODE_PX, y) && isMask(x, y - ERODE_PX) && isMask(x, y + ERODE_PX))) continue;
      const i = (y * w + x) * 4;
      ghostPx.push([withGhost.data[i], withGhost.data[i + 1], withGhost.data[i + 2]]);
      waterPx.push([without.data[i], without.data[i + 1], without.data[i + 2]]);
    }
  }
  // Medians by luminance, so a few stray pixels don't move the result.
  const medianByLuminance = (px: number[][]): number[] => {
    if (px.length === 0) return [0, 0, 0];
    const sorted = [...px].sort((a, b) => luminance(a) - luminance(b));
    return sorted[Math.floor(sorted.length / 2)];
  };
  return {
    ghostPixels: ghostPx.length,
    ghost: medianByLuminance(ghostPx),
    water: medianByLuminance(waterPx),
  };
};

test('the ghost is the scull, a full lane off, rowing, and stands off the water in every light', async ({ page }) => {
  test.slow();
  if ((await startWithGhost(page, '1:55')) !== 'ready') {
    await assertWellFormedDecline(page);
    return;
  }
  // A 1:55 ghost against the ~2:00 demo row pulls ahead slowly; wait until
  // it leads by a few metres, still close enough to be large on screen.
  await expect.poll(() => ghostLead(page), { timeout: 90_000, intervals: [500] }).toBeGreaterThanOrEqual(3);

  const g = await page.evaluate(() => (window as W).__ROWER3D_GHOST_METERS);
  expect(g?.model, 'drawn from the scull GLB (FR1)').toBe('scull');
  expect(g?.lane ?? 0, 'a full lane to port (FR3)').toBeLessThanOrEqual(-7);
  expect(g?.cadenceSpm ?? 0, 'the ghost rows (FR1)').toBeGreaterThan(18);

  for (const c of ['dawn', 'midday', 'golden', 'overcast', 'dusk']) {
    await page.evaluate((name) => (window as W).__ROWER3D_SET_CONDITIONS?.(name), c);
    for (let i = 0; i < 3; i++) await forceRender(page);
    const s = await sampleGhost(page);
    expect(s, `${c}: ghost on screen and readable`).not.toBeNull();
    // WCAG: the lighter over the darker. The ghost is the darker one (a
    // dark hull, #728 FR2), but either way round counts.
    const [lg, lw] = [luminance(s!.ghost) + 0.05, luminance(s!.water) + 0.05];
    const ratio = Math.max(lg, lw) / Math.min(lg, lw);
    console.log(
      `[ghost] ${c} pixels ${s!.ghostPixels} ghost ${s!.ghost.map((v) => v.toFixed(0))} water ${s!.water.map((v) => v.toFixed(0))} ratio ${ratio.toFixed(2)}`,
    );
    expect(s!.ghostPixels, `${c}: the ghost shows`).toBeGreaterThan(40);
    expect(ratio, `${c}: contrast against the water (FR2)`).toBeGreaterThanOrEqual(3);
  }
});

test('a ghost more than 30 m ahead carries a marker with the gap', async ({ page }) => {
  test.slow();
  if ((await startWithGhost(page, '1:40')) !== 'ready') {
    await assertWellFormedDecline(page);
    return;
  }
  await expect.poll(() => ghostLead(page), { timeout: 120_000, intervals: [1_000] }).toBeGreaterThan(32);
  await forceRender(page);
  const marker = page.locator('.rower3d-canvas-container .ghost-marker');
  await expect(marker).toBeVisible({ timeout: 5_000 });
  await expect(marker).toHaveText(/Ghost \d+ m/);
  await expect(marker).toHaveAttribute('data-ahead', 'true');
});
