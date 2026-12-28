import { test, expect, type Page } from '../../fixtures/crash-watch';
import * as fs from 'fs';
import * as path from 'path';
import { assertCanvasNotBlank } from '../helpers/assertCanvasNotBlank';
import {
  installRideHarness,
  pinTier,
  startDemoRide,
  waitForRideOutcome,
  forceRender,
  readRenderStats,
  readRideTelemetry,
} from '../helpers/engineRide';
import {
  MARKETING_SHOTS,
  type MarketingShot,
  type MarketingShotReport,
} from '../../visual/marketing-shots';
import { rowToPause, startSimulatedRaceRide } from '../helpers/marketingRace';

/**
 * #648 — the marketing screenshots the Pages deploy publishes under `docs/`.
 *
 * This replaces the retired `docs-screenshots.spec.ts`, which was built around
 * React selectors and SwiftShader baselines. Post-WebGPU cutover (#625) the
 * engine declines software adapters, so these only render on a real-GPU
 * runner; this spec lives inside the `regen-marketing-shots.yml` workflow run
 * on `linux-nvidia-gpu-runner` and never runs on SwiftShader CI.
 *
 * Shot definitions live in `playwright/visual/marketing-shots.ts` (#648 FR4 /
 * AC3). Adding a shot is a data edit there plus an `<img>` tag in
 * `docs/index.html`; this file does not change.
 *
 * The spec writes PNGs to `process.env.MARKETING_OUT_DIR` (default
 * `playwright-report/marketing-shots/`) and appends a per-shot entry to
 * `MARKETING_OUT_DIR/report.json` (#648 FR9 / AC8). The deploy job uploads
 * both as a workflow artifact and overlays the PNGs onto `docs/` before Pages
 * publish.
 */

const OUT_DIR = process.env.MARKETING_OUT_DIR
  ? path.resolve(process.env.MARKETING_OUT_DIR)
  : path.resolve(process.cwd(), 'playwright-report', 'marketing-shots');

const REPORT_PATH = path.join(OUT_DIR, 'report.json');

const LIGHTING_STORAGE_KEY = 'virtualrow:conditions';
const CAMERA_VIEW_STORAGE_KEY = 'virtualrow:camera-view';

// Run against the full Chrome-for-Testing build, not Playwright's default
// headless_shell. The headless_shell binary (installed by
// `playwright install chromium` with no `channel`) does NOT expose
// `navigator.gpu`, so WebGPU is unavailable regardless of Vulkan ICD state.
// PR #671's probe confirmed this on linux-nvidia-gpu-runner-847: the T4
// kernel driver was fully loaded, libGLX_nvidia resolved, but
// `navigator.gpu` was `absent` inside the browser. `channel: 'chromium'`
// swaps to the full Chrome-for-Testing build Playwright installs
// alongside, which ships WebGPU.
//
// The regen-marketing-shots.yml workflow installs that build with
// `npx playwright install chromium --channel chromium`.
test.use({
  channel: 'chrome',
  // MARKETING_HEADFUL=1 (set by the workflow when Xvfb wraps the run) flips
  // Chrome into headful mode. Chrome Stable's headless path on Linux does
  // NOT land WebGPU swap-chain content in page.screenshot (confirmed run
  // 41361819039: engine draws 9 commands, zero Dawn errors, canvas region
  // still reads background slate). With Xvfb + headful Chrome composites
  // the real swap-chain into the frame screenshots see.
  headless: process.env.MARKETING_HEADFUL === '1' ? false : undefined,
  launchOptions: {
    ...(process.env.PW_LOCAL_CHROME ? { executablePath: process.env.PW_LOCAL_CHROME } : {}),
    // Marketing shots need the HARDWARE WebGPU path, not SwiftShader. The
    // engine-smoke spec can mix `--use-gl=swiftshader` with
    // `--enable-unsafe-webgpu` because its contract covers the fallback
    // branch too; here we only care about the real-GPU render. Combining
    // `--use-gl=swiftshader` + `--disable-gpu-{compositing,rasterization}`
    // puts Chrome's GPU process into a software/off state that drops the
    // WebGPU surface entirely (`navigator.gpu === undefined` — confirmed on
    // runner-884, PR #671 run 41351188410, even with libGLX_nvidia and all
    // the userspace NVIDIA libs resolved on disk).
    //
    // the maintainer's Windows laptop renders cleanly with just `--enable-unsafe-webgpu`
    // because D3D12 is Chrome's default WebGPU backend on Windows. On
    // headless Linux Chrome falls back to a software adapter unless
    // `--enable-features=Vulkan` is explicitly passed — the "minimal" flag
    // set (dae6102, run 41358150390) regressed to fallback for exactly this
    // reason. ANGLE though is a WebGL concept (Dawn drives Vulkan directly
    // for WebGPU, no ANGLE involvement), so `--use-angle=vulkan` is
    // dropped as noise. `--no-sandbox` + `--disable-dev-shm-usage` are the
    // ordinary container-stability pair.
    // Vulkan only on Linux (maintainer, 10 Dec): Windows has no Vulkan ICD and the
    // flag leaves the laptop with no WebGPU adapter (#1444 D2-a records the
    // first race shots there).
    args: [
      '--enable-unsafe-webgpu',
      ...(process.platform === 'linux' ? ['--enable-features=Vulkan', '--use-angle=vulkan'] : []),
      '--no-sandbox',
      '--disable-dev-shm-usage',
    ],
  },
});

// Each shot sets its own viewport before boot; drop the config-wide default.
test.use({ viewport: null });

test.beforeAll(() => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  if (!fs.existsSync(REPORT_PATH)) {
    fs.writeFileSync(REPORT_PATH, JSON.stringify({ shots: [] }, null, 2));
  }
});

function appendReport(entry: MarketingShotReport): void {
  const existing = fs.existsSync(REPORT_PATH)
    ? (JSON.parse(fs.readFileSync(REPORT_PATH, 'utf8')) as { shots: MarketingShotReport[] })
    : { shots: [] };
  existing.shots.push(entry);
  fs.writeFileSync(REPORT_PATH, JSON.stringify(existing, null, 2));
}

async function pinLightingAndView(
  page: Page,
  lighting: MarketingShot['lighting'],
  view: MarketingShot['view'],
): Promise<void> {
  await page.addInitScript(
    ([light, viewPref, lightKey, viewKey]) => {
      try {
        localStorage.setItem(lightKey, light);
        localStorage.setItem(viewKey, viewPref);
      } catch {
        // Private mode: the chosen preset defaults harmlessly.
      }
    },
    [lighting, view, LIGHTING_STORAGE_KEY, CAMERA_VIEW_STORAGE_KEY] as const,
  );
}

/**
 * #986 — commit the shot's configured pace ghosts through the engine's
 * `__TEST_SET_GHOST_SLOTS` seam (exposed by the root layout under
 * `__PLAYWRIGHT_TESTING`). The seam sets `sessionStore.ghostChoice` for slot 0
 * and `ride.ghostSlots` for the rest; `__TEST_GHOST_CAP` lifts the engine's
 * tier cap so extras past 2 still render. Demo path otherwise skips the
 * route-config dialog, so no slot would be committed and the hero shots would
 * show a lone boat.
 */
async function installShotGhosts(page: Page, paces: readonly number[]): Promise<void> {
  await page.evaluate((p) => {
    const w = window as unknown as {
      __TEST_SET_GHOST_SLOTS?: (
        slots: readonly { kind: 'pace'; paceSPer500: number }[],
        opts?: { cap?: number },
      ) => void;
    };
    w.__TEST_SET_GHOST_SLOTS?.(
      p.map((s) => ({ kind: 'pace' as const, paceSPer500: s })),
      { cap: Math.max(0, p.length - 1) },
    );
  }, [...paces]);
}

/**
 * #1034 — commit a canned live-rower roster through the engine's
 * `__TEST_SET_REMOTE_ROWERS` seam (exposed by the root layout under
 * `__PLAYWRIGHT_TESTING`). `distanceOffsetM` is applied to the local boat's
 * distance each frame so the fleet stays fanned around the player as the
 * demo advances, and `tReceived` is re-stamped engine-side so the roster
 * never fades to stale across the shot's 8s settle. Only active when
 * `shot.remoteFleet` is set — the hero shots keep the single-boat scene.
 */
async function installShotRemoteFleet(
  page: Page,
  fleet: readonly {
    readonly playerId: string;
    readonly displayName: string;
    readonly distanceOffsetM: number;
    readonly speedMps: number;
  }[],
): Promise<void> {
  await page.evaluate((f) => {
    const w = window as unknown as {
      __TEST_SET_REMOTE_ROWERS?: (
        rowers: readonly {
          playerId: string;
          displayName: string;
          distanceOffsetM: number;
          speedMps: number;
        }[],
      ) => void;
    };
    w.__TEST_SET_REMOTE_ROWERS?.(f);
  }, [...fleet]);
}

async function hideOverlays(page: Page, selectors: readonly string[]): Promise<void> {
  if (selectors.length === 0) return;
  await page.evaluate((sel) => {
    const style = document.createElement('style');
    style.id = 'marketing-shot-hide';
    style.textContent = `${sel.join(',\n')} { display: none !important; }`;
    document.head.appendChild(style);
  }, [...selectors]);
}

async function nonZeroPixelRatio(pngBytes: Buffer): Promise<number> {
  // Cheap first-pass: a scene-rendered PNG is dominated by non-zero bytes
  // after the IHDR/IDAT headers, where a blank one compresses to a long run
  // of zeros. The hero-screenshot test does the proper decoded check; this
  // is a canary for the per-shot JSON only.
  const sampleStart = Math.min(256, pngBytes.length);
  const sample = pngBytes.subarray(sampleStart, Math.min(sampleStart + 4096, pngBytes.length));
  if (sample.length === 0) return 0;
  let nonZero = 0;
  for (const b of sample) if (b !== 0) nonZero += 1;
  return nonZero / sample.length;
}

for (const shot of MARKETING_SHOTS) {
  test(`marketing: ${shot.label}`, async ({ page, browserName }, testInfo) => {
    testInfo.setTimeout(shot.race ? 360_000 : 90_000);

    await page.setViewportSize(shot.viewport);

    // #648 black-canvas debug: capture every console message and page error
    // the browser emits during the run — WebGPU validation errors land on
    // `page.on('console')` with type 'error', and uncaught throws land on
    // `page.on('pageerror')`. Both are attached to the report entry so a
    // blank-frame failure carries the Chromium-side reason.
    const consoleLines: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      const type = msg.type();
      if (type === 'error' || type === 'warning') {
        consoleLines.push(`[${type}] ${msg.text()}`);
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err instanceof Error ? `${err.name}: ${err.message}` : String(err));
    });

    await installRideHarness(page);
    await pinTier(page, shot.tier);
    await pinLightingAndView(page, shot.lighting, shot.view);

    const outPath = path.join(OUT_DIR, shot.file);

    // Prevents the catch below from re-logging a report entry that the
    // fallback branch already wrote: a software-adapter outcome is a clean
    // skip, not an error.
    let reported = false;

    try {
      if (shot.race) await startSimulatedRaceRide(page, shot.race);
      else await startDemoRide(page);
      if (shot.ghostPaces && shot.ghostPaces.length > 0) {
        await installShotGhosts(page, shot.ghostPaces);
      }
      if (shot.remoteFleet && shot.remoteFleet.length > 0) {
        await installShotRemoteFleet(page, shot.remoteFleet);
      }
      const outcome = await waitForRideOutcome(page, 45_000);

      if (outcome !== 'ready') {
        // #648 D5/FR8 — the regen workflow's job landed on a fleet VM
        // whose NVIDIA Vulkan ICD isn't live, so Chromium's WebGPU got a
        // software adapter and the engine declined (expected and
        // documented in agents.md). Record the fallback entry, mark the
        // test skipped, and let the deploy job publish the committed
        // `docs/*.png` unchanged. Failing the job would turn a routine
        // fleet-VM gap into a red deploy for no gain — the site stays
        // served by the fallback either way.
        const telemetry = await readRideTelemetry(page);
        const health = await page.evaluate(() => window.__VIRTUALROW_WEBGPU_HEALTH);
        appendReport({
          file: shot.file,
          label: shot.label,
          tier: shot.tier,
          lighting: shot.lighting,
          view: shot.view,
          viewport: shot.viewport,
          outcome: 'fallback',
          bytes: 0,
          nonZeroPixelRatio: 0,
          fallbackReason: health?.fallbackReason ?? 'unknown',
          error: `engine declined (${browserName}, backend=${telemetry.context?.backend ?? '?'}); keeping committed fallback PNG`,
        });
        reported = true;
        test.skip(
          true,
          `marketing: ${shot.file} skipped — engine declined ` +
            `(fallback=${health?.fallbackReason ?? 'unknown'}); keeping committed fallback`,
        );
        return;
      }

      const canvas = page.locator('.rower3d-canvas-container canvas').first();
      await expect(canvas).toBeVisible({ timeout: 20_000 });
      await expect(canvas).toHaveAttribute('data-backend', 'webgpu');

      // #1444 FR3 — row the simulated race to the shot's pause point. The
      // results shot is of the results table: DOM only, no canvas to check.
      if (shot.race) {
        await rowToPause(page, shot.race);
        if (shot.race.pause === 'results') {
          await hideOverlays(page, shot.hiddenOverlays);
          const bytes = await page.screenshot({ fullPage: false });
          fs.writeFileSync(outPath, bytes);
          appendReport({
            file: shot.file,
            label: shot.label,
            tier: shot.tier,
            lighting: shot.lighting,
            view: shot.view,
            viewport: shot.viewport,
            outcome: 'ready',
            bytes: bytes.length,
            nonZeroPixelRatio: await nonZeroPixelRatio(bytes),
            consoleLines: consoleLines.slice(0, 80),
            pageErrors: pageErrors.slice(0, 20),
          });
          reported = true;
          return;
        }
      }

      // Settle the scene — GLBs, textures and post-FX arrive after the first
      // frame, and the activity HUD needs a few sim frames before the tiles
      // stop reading zero. Force a render on each wait tick so test-mode's
      // non-free-running loop advances.
      const settleStart = Date.now();
      while (Date.now() - settleStart < shot.settleMs) {
        await forceRender(page);
        await page.waitForTimeout(250);
      }

      // #648 blank-frame debug: capture adapter info + readback stats BEFORE
      // the assertion fires, so a blank-frame report entry carries why it
      // was blank even when the test errors mid-way.
      const health = await page.evaluate(() => window.__VIRTUALROW_WEBGPU_HEALTH);
      const rawAdapter = await page.evaluate(async () => {
        try {
          const nav = navigator as Navigator & { gpu?: { requestAdapter(o?: unknown): Promise<unknown> } };
          const a = (await nav.gpu?.requestAdapter({ powerPreference: 'high-performance' })) as
            | {
                info?: { vendor?: string; architecture?: string; device?: string; description?: string };
                isFallbackAdapter?: boolean;
              }
            | undefined;
          if (!a) return undefined;
          const info = a.info ?? {};
          return {
            vendor: info.vendor,
            architecture: info.architecture,
            device: info.device,
            description: info.description,
            isFallbackAdapter: a.isFallbackAdapter,
          };
        } catch {
          return undefined;
        }
      });
      const readback = await canvas.evaluate((el) => {
        const c = el as HTMLCanvasElement;
        const w = c.width;
        const h = c.height;
        const tmp = document.createElement('canvas');
        tmp.width = w;
        tmp.height = h;
        const ctx = tmp.getContext('2d');
        if (!ctx) return { w, h, nonBlank: 0, total: 0 };
        try {
          ctx.drawImage(c, 0, 0);
        } catch {
          return { w, h, nonBlank: 0, total: 0 };
        }
        let total = 0;
        let nonBlank = 0;
        for (let yi = 0; yi < 20; yi += 1) {
          for (let xi = 0; xi < 20; xi += 1) {
            const x = Math.floor(((xi + 0.5) / 20) * w);
            const y = Math.floor(((yi + 0.5) / 20) * h);
            const d = ctx.getImageData(x, y, 1, 1).data;
            total += 1;
            if (d[0] + d[1] + d[2] >= 15) nonBlank += 1;
          }
        }
        return { w, h, nonBlank, total };
      });

      // #648 blank-frame debug: write both a full-page PNG and a
      // canvas-only PNG. If the canvas-only shot shows the scene but the
      // full page is dark, the engine canvas is being covered by an
      // overlay. If both are dark, the engine really isn't presenting.
      await forceRender(page);
      const probeBytes = await page.screenshot({ fullPage: false });
      fs.writeFileSync(outPath, probeBytes);
      const probeNzr = await nonZeroPixelRatio(probeBytes);
      let canvasRegionNzr: number | undefined;
      try {
        const canvasOnlyBytes = await canvas.screenshot();
        const canvasOnlyPath = outPath.replace(/\.png$/, '-canvas.png');
        fs.writeFileSync(canvasOnlyPath, canvasOnlyBytes);
        canvasRegionNzr = await nonZeroPixelRatio(canvasOnlyBytes);
      } catch {
        // Element screenshot can fail if the canvas is scrolled out of
        // view or zero-sized; the full-page shot above still lands.
      }

      const telemetry = await readRideTelemetry(page);
      const renderStats = await readRenderStats(page);

      // Record a provisional entry BEFORE the assertion so a blank frame
      // still lands with its adapter/readback diagnostics attached. Treat
      // the shot as `ready` when EITHER drawImage readback or the Chrome
      // page.screenshot found pixels — a WebGPU canvas can present cleanly
      // while drawImage still reads zero.
      appendReport({
        file: shot.file,
        label: shot.label,
        tier: shot.tier,
        lighting: shot.lighting,
        view: shot.view,
        viewport: shot.viewport,
        outcome: readback.nonBlank > 0 || probeNzr > 0.1 ? 'ready' : 'error',
        bytes: probeBytes.length,
        nonZeroPixelRatio: probeNzr,
        gpuMs: telemetry.frame?.gpuMs,
        drawCalls: renderStats?.draws,
        sceneryDraws: renderStats?.sceneryDraws,
        adapter: health?.adapter,
        isSoftware: health?.isSoftware,
        rawAdapter,
        canvasSize: { w: readback.w, h: readback.h },
        readback: { nonBlank: readback.nonBlank, total: readback.total },
        canvasRegionNzr,
        consoleLines: consoleLines.slice(0, 80),
        pageErrors: pageErrors.slice(0, 20),
        error:
          readback.nonBlank === 0 && probeNzr <= 0.1
            ? `blank frame (drawImage=0/${readback.total}, screenshotNzr=${probeNzr.toFixed(3)}); adapter=${health?.adapter ?? '?'} isSoftware=${health?.isSoftware ?? '?'}; draws=${renderStats?.draws ?? '?'} gpuMs=${telemetry.frame?.gpuMs ?? '?'}\n--- console (${consoleLines.length}) ---\n${consoleLines.slice(0, 80).join('\n')}\n--- pageerror (${pageErrors.length}) ---\n${pageErrors.slice(0, 20).join('\n')}`
            : readback.nonBlank === 0
              ? `drawImage=0/${readback.total} but screenshot nzr=${probeNzr.toFixed(3)} — WebGPU canvas back-buffer swapped before drawImage; PNG attached is from page.screenshot`
              : undefined,
      });
      reported = true;

      // If page.screenshot already proved the frame has pixels, keep going
      // and overwrite the shot with a clean overlays-hidden version. If it
      // genuinely was blank (both readbacks zero), let assertCanvasNotBlank
      // fail the test so we don't publish a black PNG.
      if (readback.nonBlank === 0 && probeNzr <= 0.1) {
        await assertCanvasNotBlank(page, canvas);
      }
      await hideOverlays(page, shot.hiddenOverlays);
      await forceRender(page);

      const pngBytes = await page.screenshot({ fullPage: false });
      fs.writeFileSync(outPath, pngBytes);

      const nzr = await nonZeroPixelRatio(pngBytes);
      // Overwrite the provisional entry with the real success record. The
      // report file holds a list, so the duplicate is harmless; the
      // "Summarise rendered shots" step treats the latest entry per file.
      appendReport({
        file: shot.file,
        label: shot.label,
        tier: shot.tier,
        lighting: shot.lighting,
        view: shot.view,
        viewport: shot.viewport,
        outcome: 'ready',
        bytes: pngBytes.length,
        nonZeroPixelRatio: nzr,
        gpuMs: telemetry.frame?.gpuMs,
        drawCalls: renderStats?.draws,
        sceneryDraws: renderStats?.sceneryDraws,
        adapter: health?.adapter,
        isSoftware: health?.isSoftware,
        rawAdapter,
        canvasSize: { w: readback.w, h: readback.h },
        readback: { nonBlank: readback.nonBlank, total: readback.total },
        canvasRegionNzr,
        consoleLines: consoleLines.slice(0, 80),
        pageErrors: pageErrors.slice(0, 20),
      });

      // #648 AC11: zero draws is a non-skippable failure — never publish a
      // blank frame. The nonZeroPixelRatio canary catches a different class
      // (encoded-but-empty).
      expect(renderStats?.draws ?? 0, 'engine drew zero commands').toBeGreaterThan(0);
      expect(nzr, 'png is empty/zero after the header').toBeGreaterThan(0.1);
    } catch (err) {
      // Record the error entry so report.json always carries every shot.
      // The fallback branch above already appends its own entry and sets
      // `reported`, so we skip here to avoid a duplicate row.
      if (!reported) {
        const message = err instanceof Error ? err.message : String(err);
        appendReport({
          file: shot.file,
          label: shot.label,
          tier: shot.tier,
          lighting: shot.lighting,
          view: shot.view,
          viewport: shot.viewport,
          outcome: 'error',
          bytes: 0,
          nonZeroPixelRatio: 0,
          error:
            `${message}\n--- console (${consoleLines.length}) ---\n${consoleLines.slice(0, 80).join('\n')}` +
            `\n--- pageerror (${pageErrors.length}) ---\n${pageErrors.slice(0, 20).join('\n')}`,
        });
      }
      throw err;
    }
  });
}
