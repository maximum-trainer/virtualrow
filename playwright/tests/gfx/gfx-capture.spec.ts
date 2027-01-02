import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from '../../fixtures/crash-watch';
import {
  forceRender,
  installRideHarness,
  pinGpuGovernor,
  pinTier,
  readHealth,
  startDemoRide,
  waitForRideOutcome,
} from '../helpers/engineRide';
import { assertCanvasNotBlank } from '../helpers/assertCanvasNotBlank';
import { importGfxRoute, serveGfxRoute } from '../../gfx/route';
import { GFX_DEFAULT_SEASON, gfxSeasonOverride, parseVariants, selectShots, surveyShots, type GfxLighting, type GfxShot, type GfxVariant } from '../../gfx/shots';

/**
 * Graphics-quality lab capture (docs/graphics-quality-lab.md).
 *
 * For every shot × flag variant: pin the tier, lighting, camera view and the
 * graphics flags, freeze the scene, let it settle, photograph the canvas, then
 * release the GPU governor pin and sample what the frame costs. Writes
 *
 *   <GFX_OUT>/<variant>/<shot>.png   the frame
 *   <GFX_OUT>/<variant>/<shot>.json  flags applied, adapter, draws, GPU ms
 *   <GFX_OUT>/run.json               the run's shots and variants
 *
 * `npm run gfx:report -- <GFX_OUT>` turns that into metrics and a comparison.
 *
 * Needs a hardware WebGPU adapter: the engine declines SwiftShader, and a
 * declined shot is recorded as such rather than failing the run. Not part of
 * CI; it runs on the laptop (`npm run gfx:capture`).
 */

const OUT = path.resolve(
  process.env.GFX_OUT ?? path.join('reports', 'gfx', new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')),
);
/** GFX_SURVEY_LIGHTING=golden: survey at another time of day (default midday). */
const surveyLighting = (raw: string | undefined): GfxLighting => {
  const known: readonly GfxLighting[] = ['dawn', 'midday', 'golden', 'overcast', 'dusk'];
  const found = known.find((l) => l === (raw ?? 'midday'));
  if (found === undefined) throw new Error(`GFX_SURVEY_LIGHTING: unknown lighting ${raw ?? ''}`);
  return found;
};
const SHOTS = (surveyShots(process.env.GFX_SURVEY, surveyLighting(process.env.GFX_SURVEY_LIGHTING), process.env.GFX_SURVEY_AT) ?? selectShots(process.env.GFX_SHOTS)).filter(
  // GFX_SURVEY_POINTS=85,95 keeps only those survey points (a survey id ends in its point).
  (s) => !process.env.GFX_SURVEY_POINTS || !s.id.startsWith('survey-') || process.env.GFX_SURVEY_POINTS.split(',').some((p) => s.id.endsWith(`-${p.trim()}`)),
);
const VARIANTS = parseVariants(process.env.GFX_VARIANTS);
/** GFX_ROUTE=<rownative id>: a recorded course instead of the demo route (`gfx/route.ts`). */
const ROUTE = process.env.GFX_ROUTE?.trim() || null;
const SETTLE_MS = Number(process.env.GFX_SETTLE_MS ?? 10_000);
/** GFX_PASS_TIMING=1: time every pass on the GPU (empty marker passes; the frame total grows a little). */
const PASS_TIMING = process.env.GFX_PASS_TIMING === '1';
/** GFX_SKIP_PASSES=water,boat: leave those passes out of every frame, to see which draws a stray shape. */
const SKIP_PASSES = (process.env.GFX_SKIP_PASSES ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const COST_FRAMES = Number(process.env.GFX_COST_FRAMES ?? 60);
/** GFX_DPR_CAP=2: the tier's pixel-ratio cap replaced (`__VIRTUALROW_DPR_CAP`), to see what a ratio buys. */
const DPR_CAP = Number(process.env.GFX_DPR_CAP ?? 0);
/** GFX_CLIMATE=australia: ride the course as another climate (`climateOverride`, treeClimate.ts). */
const CLIMATE = process.env.GFX_CLIMATE?.trim() || null;
/** GFX_ORBIT=-60: the view's camera nudge orbit in degrees (±60), e.g. a side view of the other bank. */
const ORBIT = Number(process.env.GFX_ORBIT ?? 0) || 0;
/**
 * GFX_APPEARANCE='{"top":"red","hat":"cap"}': the rower's appearance
 * preference, stored before the page loads (`virtualrow:appearance:v2`).
 */
const APPEARANCE = process.env.GFX_APPEARANCE?.trim() || null;
// GFX_MOTION=1: no freeze. The demo ride rows live, so the frame is caught
// mid-motion (camera, oars, crew): what a temporal effect has to survive.
// Not comparable pixel for pixel between variants; judge it by eye.
const MOTION = process.env.GFX_MOTION === '1';
// GFX_MOTION_FRAMES=8 (with GFX_MOTION=1): that many more screenshots in a
// row after the first, as fast as the browser gives them (<shot>-m01.png ...),
// to measure flicker as frame-to-frame change rather than judge one frame.
const MOTION_FRAMES = MOTION ? Math.max(0, Math.min(60, Number(process.env.GFX_MOTION_FRAMES ?? 0) || 0)) : 0;
/**
 * GFX_FOCUS=f25-bramble-scrub: park the boat where it passes closest to that
 * kit model (`__ROWER3D_SCENERY.focus`), so a rebuilt model is in frame up
 * close. The ride loads once to find the spot, then again frozen there; the
 * shot's own progress is ignored. Pair it with GFX_SURVEY=side,chase and one
 * GFX_SURVEY_AT, or with named shots.
 */
const FOCUS = process.env.GFX_FOCUS?.trim() || null;
/**
 * GFX_AIM=150,30,2 (with GFX_FOCUS): the camera stands 150 m from the focus
 * model's nearest instance, on the boat's side, 2 m above the water, and
 * looks at it 30 m up (`cameraAim.ts`). For a landmark hundreds of metres
 * inland, which the rig's views leave at the frame's edge. A fourth value
 * (GFX_AIM=30,5,3,90) walks the eye that many degrees round the model, to
 * face a front that looks along the bank.
 *
 * GFX_FRONT=1 (with GFX_AIM): stand before the model's own street front (its
 * focus spot's `front`) in place of the boat's side; the turn then walks
 * round from the front. For a building whose front faces away from the water.
 * The distance then counts from the front wall (`frontM`), not the centre.
 */
const FRONT = process.env.GFX_FRONT === '1';
const AIM = (() => {
  const raw = process.env.GFX_AIM?.trim();
  if (!raw) return null;
  const [distanceM = 150, lookY = 20, eyeY = 2, turnDeg = 0] = raw.split(',').map(Number);
  return { distanceM, lookY, eyeY, turnDeg };
})();
interface FocusSpot {
  progress: number;
  lateralM: number;
  x?: number;
  z?: number;
  front?: [number, number];
  frontM?: number;
}
/** One spot per route and model: the probe load is as slow as a shot. */
const focusSpots = new Map<string, FocusSpot>();


test.use({
  // Playwright's full Chromium by default (headful runs it, not the headless
  // shell, so navigator.gpu is there). GFX_CHANNEL=chrome for Chrome Stable,
  // PW_LOCAL_CHROME=/usr/bin/chromium for a system build.
  ...(process.env.GFX_CHANNEL ? { channel: process.env.GFX_CHANNEL } : {}),
  // Headful by default: Chrome's headless path on Linux does not land the
  // WebGPU swap chain in screenshots (marketing-screenshots.spec.ts).
  headless: process.env.GFX_HEADLESS === '1',
  launchOptions: {
    ...(process.env.PW_LOCAL_CHROME ? { executablePath: process.env.PW_LOCAL_CHROME } : {}),
    args: [
      '--enable-unsafe-webgpu',
      ...(process.platform === 'linux' ? ['--enable-features=Vulkan', '--use-angle=vulkan'] : []),
      '--no-sandbox',
      '--disable-dev-shm-usage',
      ...(process.env.PW_EXTRA_CHROME_ARGS ?? '').split(/\s+/).filter((a) => a !== ''),
    ],
  },
  viewport: null,
});

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(
    path.join(OUT, 'run.json'),
    JSON.stringify({ startedAt: new Date().toISOString(), shots: SHOTS, variants: VARIANTS }, null, 2),
  );
});

async function pinShot(page: Page, shot: GfxShot, variant: GfxVariant): Promise<void> {
  await page.addInitScript(
    ({ lighting, view, freeze, spec, season, passTiming, skipPasses, appearance, dprCap, climate, orbit }) => {
      try {
        if (appearance) localStorage.setItem('virtualrow:appearance:v2', appearance);
        localStorage.setItem('virtualrow:conditions', lighting);
        localStorage.setItem('virtualrow:camera-view', view);
        // GFX_ORBIT: swing the camera round the boat (#1609 nudge), e.g. to face the other bank.
        if (orbit !== 0) localStorage.setItem('virtualrow:camera-nudge', JSON.stringify({ [view]: { distance: 1, orbitDeg: orbit } }));
        // Pins the whole flag set the same way the 🐛 panel does; `none,...`
        // makes the variant independent of the tier's defaults.
        localStorage.setItem('virtualrow:gfx-features', spec);
      } catch {
        // Private mode would leave the defaults; the JSON records what applied.
      }
      if (freeze) (window as unknown as { __ROWER3D_FREEZE?: unknown }).__ROWER3D_FREEZE = freeze;
      // The season follows today's date otherwise, so the same run would
      // look different in December and in June.
      (window as unknown as { __ROWER3D_SEASON?: string }).__ROWER3D_SEASON = season;
      // GFX_PASS_TIMING=1: the GPU timer stamps after every pass.
      if (passTiming) (window as unknown as { __ROWER3D_PASS_TIMING?: boolean }).__ROWER3D_PASS_TIMING = true;
      // GFX_SKIP_PASSES: passes left out of every frame (frameGraph.ts).
      if (skipPasses.length > 0) (window as unknown as { __ROWER3D_SKIP_PASSES?: string[] }).__ROWER3D_SKIP_PASSES = skipPasses;
      if (dprCap > 0) (window as unknown as { __VIRTUALROW_DPR_CAP?: number }).__VIRTUALROW_DPR_CAP = dprCap;
      if (climate) (window as unknown as { __ROWER3D_CLIMATE?: string }).__ROWER3D_CLIMATE = climate;
    },
    {
      lighting: shot.lighting,
      view: shot.view,
      freeze: MOTION ? null : { progress: shot.progress, time: shot.time, ...(shot.coach === true ? { coach: true } : {}) },
      spec: variant.spec,
      // GFX_SEASON overrides every shot's season (spring, summer, autumn, winter).
      season: gfxSeasonOverride() ?? shot.season ?? GFX_DEFAULT_SEASON,
      passTiming: PASS_TIMING,
      skipPasses: SKIP_PASSES,
      appearance: APPEARANCE,
      dprCap: DPR_CAP,
      climate: CLIMATE,
      orbit: ORBIT,
    },
  );
}

const percentile = (values: number[], p: number): number | null => {
  const sorted = values.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? null;
};

for (const variant of VARIANTS) {
  for (const shot of SHOTS) {
   test.describe(`${variant.name} / ${shot.id}`, () => {
    // A phone shot draws at the phone's pixel ratio: a deviceScaleFactor
    // needs a fixed viewport (the null one cannot carry it), and the engine
    // then renders at min(ratio, the tier's cap) like the phone (#731).
    if (shot.pixelRatio !== undefined && shot.pixelRatio !== 1) {
      test.use({ viewport: shot.viewport, deviceScaleFactor: shot.pixelRatio });
    }
    test(`gfx ${variant.name} / ${shot.id}`, async ({ page }) => {
      test.setTimeout(180_000);
      const dir = path.join(OUT, variant.name);
      fs.mkdirSync(dir, { recursive: true });
      const record = (extra: Record<string, unknown>) =>
        fs.writeFileSync(
          path.join(dir, `${shot.id}.json`),
          JSON.stringify({ shot, variant, capturedAt: new Date().toISOString(), ...extra }, null, 2),
        );

      const pageErrors: string[] = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      const route = ROUTE ?? shot.route ?? null;
      const openRide = async (target: Page, framed: GfxShot): Promise<string> => {
        await target.setViewportSize(framed.viewport);
        await installRideHarness(target);
        await pinGpuGovernor(target);
        await pinTier(target, framed.tier);
        await pinShot(target, framed, variant);
        if (route !== null) {
          await serveGfxRoute(target, route);
          await importGfxRoute(target, route, framed.viewport);
          await startDemoRide(target, { inApp: true });
        } else {
          await startDemoRide(target);
        }
        return waitForRideOutcome(target, 60_000);
      };

      let focusSpot: FocusSpot | null = null;
      if (FOCUS !== null) {
        const key = `${route ?? 'demo'}|${FOCUS}`;
        focusSpot = focusSpots.get(key) ?? null;
        if (focusSpot === null) {
          const probe = await page.context().newPage();
          let nearby: string[] = [];
          if ((await openRide(probe, shot)) === 'ready') {
            [focusSpot, nearby] = await probe.evaluate((id) => {
              const scenery = (window as unknown as { __ROWER3D_SCENERY?: { focus?: Record<string, FocusSpot> } }).__ROWER3D_SCENERY;
              // The models that share the asked one's first three name parts, to tell a typo from an absent model.
              const stem = id.split('-').slice(0, 3).join('-');
              return [scenery?.focus?.[id] ?? null, Object.keys(scenery?.focus ?? {}).filter((k) => k.startsWith(stem)).slice(0, 12)] as const;
            }, FOCUS);
          }
          await probe.close();
          if (focusSpot === null) throw new Error(`GFX_FOCUS: no instance of ${FOCUS} on this route (alike: ${nearby.join(', ') || 'none'})`);
          focusSpots.set(key, focusSpot);
        }
      }
      const framed: GfxShot = focusSpot === null ? shot : { ...shot, progress: focusSpot.progress };

      if ((await openRide(page, framed)) !== 'ready') {
        const health = await readHealth(page);
        record({ outcome: 'declined', fallbackReason: health?.fallbackReason ?? 'unknown' });
        test.skip(true, `engine declined (${health?.fallbackReason ?? 'unknown'}): needs a hardware WebGPU adapter`);
        return;
      }

      const canvas = page.locator('.rower3d-canvas-container canvas').first();
      await expect(canvas).toBeVisible({ timeout: 20_000 });
      if (AIM !== null && focusSpot?.x !== undefined && focusSpot.z !== undefined) {
        const aim = {
          at: [focusSpot.x, AIM.lookY, focusSpot.z],
          // With GFX_FRONT the distance counts from the front wall, not the
          // footprint's centre: a deep block's wall stands further out.
          distanceM: AIM.distanceM + (FRONT && focusSpot.front ? (focusSpot.frontM ?? 0) : 0),
          eyeY: AIM.eyeY,
          turnDeg: AIM.turnDeg,
          ...(FRONT && focusSpot.front ? { from: focusSpot.front } : {}),
        };
        await page.evaluate((a) => {
          (window as unknown as { __ROWER3D_CAMERA_AIM?: unknown }).__ROWER3D_CAMERA_AIM = a;
        }, aim);
      }

      if (shot.boatCam !== undefined) {
        await page.evaluate((boat) => {
          (window as unknown as { __ROWER3D_CAMERA_AIM?: unknown }).__ROWER3D_CAMERA_AIM = { boat };
        }, shot.boatCam);
      }

      const settleStart = Date.now();
      while (Date.now() - settleStart < SETTLE_MS) {
        await forceRender(page);
        await page.waitForTimeout(250);
      }
      await assertCanvasNotBlank(page, canvas);
      // Everything but the canvas goes: HUD, mini-map, place captions, badges.
      // `visibility` (not `display`) so no layout moves and the canvas, which
      // re-asserts `visible`, still shows inside its hidden ancestors.
      // GFX_KEEP_HUD=1 keeps the HUD, to judge framing as a rower sees it.
      if (process.env.GFX_KEEP_HUD !== '1') await page.addStyleTag({
        content:
          'body * { visibility: hidden !important; } ' +
          '.rower3d-canvas-container, .rower3d-canvas-container canvas { visibility: visible !important; }',
      });
      await forceRender(page);
      await page.waitForTimeout(300);
      const shutter = process.env.GFX_KEEP_HUD === '1' ? page : canvas;
      await shutter.screenshot({ path: path.join(dir, `${shot.id}.png`), animations: 'disabled', timeout: 30_000 });
      for (let m = 1; m <= MOTION_FRAMES; m += 1) {
        // Headless, the engine draws when asked: one new frame, ~50 ms of ride on.
        await page.waitForTimeout(50);
        await forceRender(page);
        await shutter.screenshot({ path: path.join(dir, `${shot.id}-m${String(m).padStart(2, '0')}.png`), animations: 'disabled', timeout: 30_000 });
      }

      // Release the governor pin and sample what this frame costs. The image
      // is already taken, so a render-scale step from here on cannot touch it.
      await page.evaluate(() => {
        delete (window as unknown as { __ROWER3D_FORCE_GPU_MS?: number }).__ROWER3D_FORCE_GPU_MS;
      });
      const gpuMs: number[] = [];
      const cpuMs: number[] = [];
      const passMs: Record<string, number[]> = {};
      for (let i = 0; i < COST_FRAMES; i += 1) {
        await forceRender(page);
        await page.waitForTimeout(16);
        const frame = await page.evaluate(
          () => (window as unknown as { __ROWER3D_FRAME_STATS?: { gpuMs?: number; cpuMs?: number; passMs?: Record<string, number> } }).__ROWER3D_FRAME_STATS,
        );
        if (frame?.gpuMs !== undefined) gpuMs.push(frame.gpuMs);
        if (frame?.cpuMs !== undefined) cpuMs.push(frame.cpuMs);
        for (const [name, ms] of Object.entries(frame?.passMs ?? {})) (passMs[name] ??= []).push(ms);
      }

      const probe = await page.evaluate(() => {
        const w = window as unknown as Record<string, unknown>;
        return {
          features: w['__VIRTUALROW_GFX_FEATURES'] ?? null,
          renderStats: w['__ROWER3D_RENDER_STATS'] ?? null,
          health: w['__VIRTUALROW_WEBGPU_HEALTH'] ?? null,
          // Which boats drew and from what: the player's mesh, the fleet and
          // the ghost ('scull' from the kit, or the 'placeholder').
          // Which line the scene was built on (a background trace swaps it).
          line: w['__SELECTED_ROUTE'] ?? null,
          camera: w['__ROWER3D_CAMERA'] ?? null,
          // What the horizon is made of: the distant rows (`@far`/`@mid`)
          // and the terrain's own hills.
          horizon: (() => {
            const sc = w['__ROWER3D_SCENERY'] as { registeredAtFirstFrame?: string[] | null; relief?: unknown } | undefined;
            const ids = sc?.registeredAtFirstFrame ?? [];
            return { relief: sc?.relief ?? null, models: ids.filter((id) => /@(far|mid)$|^m-|^f\d/.test(id)) };
          })(),
          boats: {
            boat: w['__ROWER3D_BOAT'] ?? null,
            fleet: (w['__ROWER3D_FLEET'] as { model?: unknown; length?: unknown } | undefined)?.model ?? null,
            ghost: (w['__ROWER3D_GHOST_METERS'] as { model?: unknown } | undefined)?.model ?? null,
          },
          // What the enrichment made of the course's water: source, width,
          // the share of the line on water, land or unknown.
          enrichment: (() => {
            for (let i = 0; i < localStorage.length; i += 1) {
              const key = localStorage.key(i);
              if (!key?.startsWith('virtualrow:route-enrichment:')) continue;
              const entry = JSON.parse(localStorage.getItem(key) ?? 'null') as { data?: Record<string, unknown> } | null;
              const d = entry?.data;
              if (d) return { source: d['source'] ?? null, waterBodyType: d['waterBodyType'] ?? null, waterWidthMeters: d['waterWidthMeters'] ?? null, waterDetection: d['waterDetection'] ?? null, lakes: Array.isArray((d['lakes'] as { polygons?: unknown[] } | undefined)?.polygons) ? (d['lakes'] as { polygons: unknown[] }).polygons.length : null };
            }
            return null;
          })(),
          // Where each landscape layer came from and how much of it (#762).
          landscape: w['__ROWER3D_LANDSCAPE'] ?? null,
          // The bridges enrichment found on the course, from its cache entry.
          crossings: (() => {
            for (let i = 0; i < localStorage.length; i += 1) {
              const key = localStorage.key(i);
              if (!key?.startsWith('virtualrow:route-enrichment:')) continue;
              const entry = JSON.parse(localStorage.getItem(key) ?? 'null') as { data?: { crossings?: unknown[] } } | null;
              if (entry?.data?.crossings) return entry.data.crossings;
            }
            return null;
          })(),
          // The landforms placed from the elevation grid, and how the
          // scenery sits on the ground (#763 FR9, #886 FR5).
          scenery: (() => {
            const sc = w['__ROWER3D_SCENERY'] as { relief?: unknown; grounding?: unknown; composed?: unknown[]; focus?: Record<string, { count?: number }> } | undefined;
            const route = w['__ROWER3D_ROUTE'] as { spans?: unknown[]; ramps?: unknown[] } | undefined;
            // Instances per kit model on the whole course: the variety count.
            const models = sc?.focus ? Object.fromEntries(Object.entries(sc.focus).map(([id, f]) => [id, f.count ?? null])) : null;
            return sc ? { relief: sc.relief ?? null, grounding: sc.grounding ?? null, spans: route?.spans ?? null, ramps: route?.ramps ?? null, composed: sc.composed ?? null, models } : null;
          })(),
        };
      });
      const adapter = await page.evaluate(async () => {
        const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<{ info?: Record<string, string> } | null> } }).gpu;
        const a = await gpu?.requestAdapter();
        return a?.info ? { vendor: a.info['vendor'], architecture: a.info['architecture'], description: a.info['description'] } : null;
      });

      // What the page really drew at: the CSS-to-device ratio and the
      // canvas's backing store (the tier caps the ratio, #731).
      const pixels = await page.evaluate(() => {
        const c = document.querySelector<HTMLCanvasElement>('.rower3d-canvas-container canvas');
        // #493: whether the water drew as lake polygons or the ribbon.
        const polygonWater = (window as unknown as { __ROWER3D_POLYGON_WATER?: unknown }).__ROWER3D_POLYGON_WATER ?? null;
        const waterDetection = (window as unknown as { __ROWER3D_WATER_DETECTION?: unknown }).__ROWER3D_WATER_DETECTION ?? null;
        return { devicePixelRatio: window.devicePixelRatio, backing: c ? [c.width, c.height] : null, polygonWater, waterDetection };
      });
      record({
        outcome: 'captured',
        route: route ?? 'demo',
        focus: FOCUS === null ? null : { id: FOCUS, ...focusSpot },
        pixels,
        features: probe.features,
        renderStats: probe.renderStats,
        scenery: probe.scenery,
        crossings: probe.crossings,
        landscape: probe.landscape,
        enrichment: probe.enrichment,
        boats: probe.boats,
        line: probe.line,
        camera: probe.camera,
        horizon: probe.horizon,
        health: probe.health,
        adapter,
        cost: {
          frames: COST_FRAMES,
          gpuMsP50: percentile(gpuMs, 0.5),
          gpuMsP95: percentile(gpuMs, 0.95),
          cpuMsP50: percentile(cpuMs, 0.5),
          cpuMsP95: percentile(cpuMs, 0.95),
          // GFX_PASS_TIMING=1: each pass's median GPU time, ms.
          ...(PASS_TIMING ? { passMsP50: Object.fromEntries(Object.entries(passMs).map(([name, ms]) => [name, percentile(ms, 0.5)])) } : {}),
        },
        pageErrors,
      });

      // A misspelt flag would silently photograph the wrong variant.
      const unknownFlags = (probe.features as { unknown?: string[] } | null)?.unknown ?? [];
      expect(unknownFlags, `unknown graphics flags in variant "${variant.name}"`).toEqual([]);
    });
   });
  }
}
