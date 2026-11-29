import { test, expect } from '../fixtures/crash-watch';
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
 * #916 FR4 / #847 bark — a tier-E oak renders its trunk through the shared
 * bark KTX2 (`public/assets/flora/bark/deciduous.ktx2`, authored by #925) and
 * the UVs `build_scenery.py` writes on the trunk primitive (added by #934).
 *
 * Scenario (the issue's own: "bark texture reads from chase cam")
 *   Given a demo row at tier medium with a tier-E kit tree registered in view
 *   When the engine has drawn a settled frame
 *   Then pixels classified as bark (brown hue, R > G > B) show a luma
 *     stddev at least 3× that of flat (near-grey / near-blue) reference
 *     pixels of the same frame
 *
 * The 3× ratio is the #847 acceptance criterion: a flat-colour trunk
 * reads the palette's single linear albedo and stddev ≈ 0; a textured
 * trunk picks up the KTX2's per-texel detail and spreads luma.
 *
 * Runs on the GPU runner. On a runner without a hardware adapter the
 * engine declines and the spec asserts the fallback (#542 NFR5). If a
 * particular run of the demo doesn't happen to land a tier-E kit tree
 * in the chase view's lower band, the spec skips with a readable
 * message rather than false-failing — the regression signal comes from
 * runs where the frame has bark to measure.
 */

const ROW_MS = 30_000;
const BARK_SAMPLE_FLOOR = 500;
const VARIANCE_RATIO = 3;

test('tier-E oak bark reads through chase cam with ≥3× luma variance (#916 FR4)', async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 1280, height: 720 });
  await installRideHarness(page);
  await pinTier(page, 'medium');
  await startDemoRide(page);

  const outcome = await waitForRideOutcome(page, 45_000);
  if (outcome !== 'ready') {
    await assertWellFormedDecline(page);
    return;
  }

  const canvas = page.locator('.rower3d-canvas-container canvas').first();
  await expect(canvas).toHaveAttribute('data-backend', 'webgpu');

  // Row long enough for tier-E GLBs to stream in and the chase camera to settle.
  const start = Date.now();
  while (Date.now() - start < ROW_MS) {
    await forceRender(page);
    await page.waitForTimeout(250);
  }
  await forceRender(page);

  // Confirm at least one tier-E tree (e01..e15) is registered with the
  // mesh pass — otherwise the chase view has no bark pixels to assert.
  const tierEIds = await page.evaluate(() => {
    const scn = (
      window as unknown as {
        __ROWER3D_SCENERY?: {
          nearStartIds?: string[];
          reveals?: { id: string }[];
          registeredAtFirstFrame?: string[] | null;
        };
      }
    ).__ROWER3D_SCENERY;
    if (!scn) return [] as string[];
    const ids = new Set<string>();
    for (const id of scn.nearStartIds ?? []) ids.add(id);
    for (const r of scn.reveals ?? []) ids.add(r.id);
    for (const id of scn.registeredAtFirstFrame ?? []) ids.add(id);
    return [...ids].filter((id) => /^e\d+-/i.test(id));
  });
  test.skip(
    tierEIds.length === 0,
    `no tier-E kit tree registered in this demo run (window ${ROW_MS} ms); bark variance cannot be measured`,
  );

  // Read the composited frame and classify pixels in the lower centre band —
  // where trees fall in the chase view — into "bark" (warm brown hue, with
  // R > G > B and a moderate saturation floor) vs "flat reference" (low
  // channel spread, i.e. the water or near-grey sky bands the scene averages
  // to). Then compute per-group luma stddev.
  const png = (await canvas.screenshot()).toString('base64');
  const stats = await page.evaluate(async ({ data }) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    const ctx = tmp.getContext('2d');
    if (!ctx) return { error: 'no-2d-context' as const };
    ctx.drawImage(img, 0, 0);
    const x0 = Math.floor(w * 0.1);
    const x1 = Math.floor(w * 0.9);
    const y0 = Math.floor(h * 0.35);
    const y1 = Math.floor(h * 0.85);
    const rw = x1 - x0;
    const rh = y1 - y0;
    const px = ctx.getImageData(x0, y0, rw, rh).data;
    const bark: number[] = [];
    const flat: number[] = [];
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i];
      const g = px[i + 1];
      const b = px[i + 2];
      const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      // Bark: warm brown. R is the dominant channel, blue is lowest, the
      // value is in the mid range (bright sky-reflected tree-tops / shadowed
      // undersides drop out), and there is enough red-blue separation that
      // a greyscale band can't masquerade as bark.
      const isBark = r > g && g >= b && r - b >= 20 && r >= 40 && r <= 220;
      // Flat reference: the frame's near-neutral regions (sky band and water
      // band of the chase view), identified by small channel spread. A
      // textured facade would also pick up variance; the water and sky
      // do not, so their stddev is the baseline we compare bark against.
      const spread = Math.max(r, g, b) - Math.min(r, g, b);
      const isFlat = spread < 12 && y > 20 && y < 240;
      if (isBark) bark.push(y);
      else if (isFlat) flat.push(y);
    }
    const stddev = (arr: number[]): number => {
      if (arr.length < 10) return 0;
      let mean = 0;
      for (const v of arr) mean += v;
      mean /= arr.length;
      let sq = 0;
      for (const v of arr) sq += (v - mean) * (v - mean);
      return Math.sqrt(sq / arr.length);
    };
    return {
      bark: bark.length,
      flat: flat.length,
      barkSd: stddev(bark),
      flatSd: stddev(flat),
      w,
      h,
    };
  }, { data: png });

  expect(stats.error, 'frame readback should succeed').toBeUndefined();
  if ('error' in stats) return;

  console.log(
    `[bark-variance] ids=${tierEIds.join(',')} bark=${stats.bark} σ=${stats.barkSd.toFixed(2)} ` +
      `flat=${stats.flat} σ=${stats.flatSd.toFixed(2)} (frame ${stats.w}×${stats.h})`,
  );

  // If the chase view this run doesn't land enough bark-coloured pixels in
  // the sample band (e.g. the boat is between trees), skip rather than
  // false-fail. A regression where the textured path breaks and every bark
  // pixel reads flat palette would still fire via the stddev assertion on
  // the next run that has trees in frame.
  test.skip(
    stats.bark < BARK_SAMPLE_FLOOR,
    `too few bark-coloured pixels this run (${stats.bark} < ${BARK_SAMPLE_FLOOR}); bark variance cannot be asserted`,
  );
  // The flat reference needs enough samples to be meaningful; the sky/water
  // bands of a chase view almost always clear this.
  expect(stats.flat, 'need flat reference pixels to compare bark variance against').toBeGreaterThanOrEqual(
    BARK_SAMPLE_FLOOR,
  );

  expect(
    stats.barkSd,
    `bark luma stddev (${stats.barkSd.toFixed(2)}) should be at least ${VARIANCE_RATIO}× the flat ` +
      `reference's (${stats.flatSd.toFixed(2)}). A failure here means the textured bark path ` +
      `(sceneryMeshPass + kitTextureLoader) stopped sampling the KTX2 and dropped back to the ` +
      `flat palette.`,
  ).toBeGreaterThanOrEqual(VARIANCE_RATIO * stats.flatSd);
});
