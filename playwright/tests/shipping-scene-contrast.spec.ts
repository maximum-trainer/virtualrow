import { test, expect, type Page } from '../fixtures/crash-watch';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { expectSceneAlive } from '../utils/scene-health';
import { openDevices, closeDevices } from '../utils/devices';

/**
 * Issue #433 — the intensities in `themeConfig.ts` were fit against the
 * automation scene, which drops the PMREM sky map, the wake, the horizon
 * silhouette and the ground cover; a rower renders the scene the shipping
 * opt-in (#419) restores. This spec runs the same bank/water/sky classifier
 * `scene-contrast.spec.ts` uses, per tier and per `Conditions` preset, but
 * with `__VIRTUALROW_SHIPPING_SCENE = true` so the classification is of the
 * scene that ships.
 *
 * The log line each case prints is the record #433's retune reads: `water`,
 * `left`, `right`, `sky`, the two water-to-bank distances, and the two
 * ground shares. A missed contrast band is the same failure #269/#291 catch
 * on the automation scene — a bank that reads as water, or no bank at all —
 * and the same gates decide it. The point of running it under the flag is to
 * catch the failure where a rower actually meets it.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mockBluetoothPath = path.resolve(__dirname, '../mock-bluetooth.js');

/**
 * Threshold matching `scene-contrast.spec.ts`.
 *
 * Ground pixels sit at least 40 units from the water in RGB space; anything
 * closer is either the water itself or a bank that has faded into it.
 */
const GROUND_APART = 40;
const DISTINCT_SHARE = 0.08;

async function waitForDeviceConnected(page: Page, label: string) {
  await page.waitForFunction(
    (l) => {
      const containers = Array.from(document.querySelectorAll('.bluetooth-device-container'));
      const target = containers.find((c) =>
        c.querySelector('.device-name')?.textContent?.includes(l),
      );
      return target?.querySelector('.device-status')?.textContent?.includes('Connected') ?? false;
    },
    label,
    { timeout: 10_000 },
  );
}

type Tier = 'basic' | 'low' | 'medium' | 'high' | 'extra-high';
type Preset = 'dawn' | 'midday' | 'golden' | 'overcast' | 'dusk';

async function rowAndClassifyShipping(page: Page, tier: Tier, preset: Preset) {
  await page.addInitScript(
    ({ mode, condition }) => {
      const w = window as unknown as Record<string, unknown>;
      w.__VIRTUALROW_PERFORMANCE_MODE = mode;
      // The whole point: lift automation's cost gates so the classification
      // measures the scene a rower renders, not the bare one.
      w.__VIRTUALROW_SHIPPING_SCENE = true;
      try {
        localStorage.setItem('virtualrow:conditions', condition);
      } catch {
        /* storage disabled: the shot falls back to the pinned midday default */
      }
    },
    { mode: tier, condition: preset },
  );
  await page.addInitScript({ content: fs.readFileSync(mockBluetoothPath, 'utf8') });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('./');

  await openDevices(page);
  await page.getByRole('button', { name: 'Connect rowing machine', exact: true }).click();
  await waitForDeviceConnected(page, 'Concept2 PM5');
  await page.evaluate(() => {
    const containers = Array.from(document.querySelectorAll('.bluetooth-device-container'));
    const hr = containers.find((c) =>
      c.querySelector('.device-name')?.textContent?.includes('Heart Rate Monitor'),
    );
    (hr?.querySelector('button.btn-connect') as HTMLButtonElement)?.click();
  });
  await waitForDeviceConnected(page, 'Heart Rate Monitor');
  await closeDevices(page);
  await page.evaluate(() =>
    (document.querySelector('.btn-start-workout') as HTMLButtonElement)?.click(),
  );
  await expect(page.locator('.rower3d-canvas-container')).toBeVisible({ timeout: 30_000 });
  await expectSceneAlive(page, 'the shipping-scene contrast frame');

  // Wait for a horizon to form, exactly as `scene-contrast.spec.ts` does.
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const canvas = document.querySelector(
            '.rower3d-canvas-container canvas',
          ) as HTMLCanvasElement | null;
          if (!canvas) return 0;
          const flat = document.createElement('canvas');
          flat.width = canvas.width;
          flat.height = canvas.height;
          const ctx = flat.getContext('2d');
          if (!ctx) return 0;
          ctx.drawImage(canvas, 0, 0);
          const band = Math.max(1, flat.height >> 4);
          const meanLuma = (y: number) => {
            const { data } = ctx.getImageData(0, y, flat.width, band);
            let sum = 0;
            for (let i = 0; i < data.length; i += 4) {
              sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
            }
            return sum / (data.length / 4);
          };
          const top = meanLuma(0);
          const bottom = meanLuma(flat.height - band - 1);
          if (top < 100) return 0;
          return Math.abs(top - bottom);
        }),
      {
        timeout: 60_000,
        intervals: [500, 1000, 2000],
        message: 'the frame never gained a horizon, so the scene never finished drawing',
      },
    )
    .toBeGreaterThan(40);

  return page.evaluate((groundApart) => {
    window.__ROWER3D_FORCE_RENDER?.();
    const canvas = document.querySelector(
      '.rower3d-canvas-container canvas',
    ) as HTMLCanvasElement | null;
    if (!canvas) return null;
    const flat = document.createElement('canvas');
    flat.width = canvas.width;
    flat.height = canvas.height;
    const ctx = flat.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ff00ff';
    ctx.fillRect(0, 0, flat.width, flat.height);
    ctx.drawImage(canvas, 0, 0);

    const { data } = ctx.getImageData(0, 0, flat.width, flat.height);
    const W = flat.width;
    const H = flat.height;

    const at = (x: number, y: number): [number, number, number] => {
      const i = (y * W + x) * 4;
      return [data[i], data[i + 1], data[i + 2]];
    };
    const apart = (a: [number, number, number], b: [number, number, number]) =>
      Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    /**
     * Chromaticity: colour normalised by its own brightness, so a dim bluish
     * pixel and a dim brownish pixel sit far apart even when both end up near
     * (20,20,30) in sRGB. The euclidean `apart` above compresses that gap to
     * nothing at `high` + `dusk`, where the dusk env map darkens the water
     * mirror pass toward the bank's own luminance — the pixels are still
     * clearly different hues, just at the same brightness.
     *
     * Returned distance is in [0, √2]; 0.05 is wide enough to tell a bluish
     * water from a brownish bank at dusk and tight enough that it does not
     * add noise to the daylight cases (left + right ground share only grows
     * under this test, never shrinks, so every currently-passing combo stays
     * passing). #455 Phase 4 follow-up to Phase 2's deferred `high` tier.
     */
    const chromaticity = (c: [number, number, number]) => {
      const total = Math.max(1, c[0] + c[1] + c[2]);
      return [c[0] / total, c[1] / total, c[2] / total] as [number, number, number];
    };
    const chromaticApart = (a: [number, number, number], b: [number, number, number]) => {
      const ca = chromaticity(a);
      const cb = chromaticity(b);
      return Math.hypot(ca[0] - cb[0], ca[1] - cb[1], ca[2] - cb[2]);
    };
    const CHROMATIC_APART = 0.05;
    const median = (values: number[]) => {
      if (!values.length) return 0;
      values.sort((a, b) => a - b);
      return values[Math.floor(values.length / 2)];
    };

    const skyReds: number[] = [];
    const skyGreens: number[] = [];
    const skyBlues: number[] = [];
    for (let y = 0; y < Math.floor(H * 0.06); y += 1) {
      for (let x = Math.floor(W * 0.4); x < Math.floor(W * 0.6); x += 2) {
        const [r, g, b] = at(x, y);
        skyReds.push(r);
        skyGreens.push(g);
        skyBlues.push(b);
      }
    }
    const sky: [number, number, number] = [median(skyReds), median(skyGreens), median(skyBlues)];

    const SKY_BAND = 0.45;
    const isSky = (pixel: [number, number, number], y: number) =>
      y < H * SKY_BAND && apart(pixel, sky) <= 40;

    const contentOf = (xFrom: number, xTo: number) => {
      const reds: number[] = [];
      const greens: number[] = [];
      const blues: number[] = [];
      let looked = 0;
      for (let y = 0; y < H; y += 2) {
        for (let x = Math.floor(xFrom * W); x < Math.floor(xTo * W); x += 2) {
          const [r, g, b] = at(x, y);
          looked += 1;
          if (isSky([r, g, b], y)) continue;
          reds.push(r);
          greens.push(g);
          blues.push(b);
        }
      }
      return {
        colour: [median(reds), median(greens), median(blues)] as [number, number, number],
        share: looked ? reds.length / looked : 0,
      };
    };

    const middle = contentOf(0.42, 0.58);
    const left = contentOf(0.0, 0.12);
    const right = contentOf(0.88, 1.0);

    const groundShareOf = (
      xFrom: number,
      xTo: number,
      water: [number, number, number],
    ) => {
      let nonSky = 0;
      let ground = 0;
      for (let y = 0; y < H; y += 2) {
        for (let x = Math.floor(xFrom * W); x < Math.floor(xTo * W); x += 2) {
          const [r, g, b] = at(x, y);
          if (isSky([r, g, b], y)) continue;
          nonSky += 1;
          const pixel: [number, number, number] = [r, g, b];
          // Euclidean apart catches a daylight bank; chromaticApart catches a
          // dusk bank that lives at the same brightness as the water but a
          // different hue (see note on `chromaticApart`).
          if (
            apart(pixel, water) > groundApart ||
            chromaticApart(pixel, water) > CHROMATIC_APART
          )
            ground += 1;
        }
      }
      return nonSky ? ground / nonSky : 0;
    };

    const leftGroundShare = groundShareOf(0.0, 0.12, middle.colour);
    const rightGroundShare = groundShareOf(0.88, 1.0, middle.colour);

    let empty = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 200 && data[i + 2] > 200 && data[i + 1] < 60) empty += 1;
    }

    return {
      empty: empty / (W * H),
      water: middle.colour,
      leftGround: left.colour,
      rightGround: right.colour,
      sky,
      leftShare: left.share,
      rightShare: right.share,
      leftGroundShare,
      rightGroundShare,
      waterToLeft: apart(middle.colour, left.colour),
      waterToRight: apart(middle.colour, right.colour),
    };
  }, GROUND_APART);
}

// #455 D7: push CI runs the three overlapping tiers (`basic`/`medium`/
// `extra-high`), one per Windows shard; endurance CI picks up `low` and
// `high` as extras when VIRTUALROW_SHIPPING_CONTRAST_ONLY_EXTRAS=1 is
// set in its workflow step. All five tiers run between push and endurance.
// `high`+`dusk` was deferred from PR #460 because the water mirror pass
// at dusk darkens to the same brightness as the bank, collapsing the
// RGB-euclidean `GROUND_APART` gate; the chromaticApart disjunctive
// classifier added above fixes that, so endurance now covers `high` too.
// Log lines prefixed `[shipping-contrast]` so a grep pulls the whole
// grid out of a run.
const ENDURANCE_ONLY_EXTRAS =
  process.env.VIRTUALROW_SHIPPING_CONTRAST_ONLY_EXTRAS === '1';
const TIERS: readonly Tier[] = ENDURANCE_ONLY_EXTRAS
  ? (['low', 'high'] as const)
  : (['basic', 'medium', 'extra-high'] as const);
const PRESETS: readonly Preset[] = ['dawn', 'midday', 'golden', 'overcast', 'dusk'] as const;

for (const tier of TIERS) {
  for (const preset of PRESETS) {
    test(`shipping scene, ${tier}, ${preset}: bank is told from water`, async ({ page }) => {
      test.slow();

      const seen = await rowAndClassifyShipping(page, tier, preset);

      expect(seen, 'no canvas to classify').not.toBeNull();
      const {
        empty, water, leftGround, rightGround, sky, leftShare, rightShare,
        waterToLeft, waterToRight, leftGroundShare, rightGroundShare,
      } = seen!;

      const show = (c: [number, number, number]) => `rgb(${c.join(',')})`;
      console.log(
        `[shipping-contrast ${tier} ${preset}] water=${show(water)} left=${show(leftGround)} ` +
          `right=${show(rightGround)} sky=${show(sky)} | water-to-bank ` +
          `${waterToLeft.toFixed(0)}/${waterToRight.toFixed(0)} | non-sky share ` +
          `${(leftShare * 100).toFixed(0)}%/${(rightShare * 100).toFixed(0)}% | ground share ` +
          `${(leftGroundShare * 100).toFixed(0)}%/${(rightGroundShare * 100).toFixed(0)}% ` +
          `empty=${(empty * 100).toFixed(1)}%`,
      );

      // The gates from `scene-contrast.spec.ts`, applied to the shipping frame.
      // A miss is a #433 finding — the log line above says which combo missed
      // and by how much, which is what the retune reads.
      expect(empty, 'the frame was largely unrendered').toBeLessThan(0.2);
      for (const [side, share] of [
        ['left', leftShare],
        ['right', rightShare],
      ] as const) {
        expect(
          share,
          `only ${(share * 100).toFixed(0)}% of the ${side} of the frame is anything other ` +
            'than sky, so there is no ground on that side',
        ).toBeGreaterThan(0.2);
      }
      for (const [side, share] of [
        ['left', leftGroundShare],
        ['right', rightGroundShare],
      ] as const) {
        expect(
          share,
          `only ${(share * 100).toFixed(0)}% of the ${side} of the frame is ground that ` +
            'looks any different from the water, so there is no bank anyone could see',
        ).toBeGreaterThan(DISTINCT_SHARE);
      }
    });
  }
}
