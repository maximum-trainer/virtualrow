// #1524 (UX-16) laptop GPU check. A six-boat regatta on the local race
// simulator over the Charles demo route at 1024 x 768, in the chase and side
// cameras. Once a second for the whole race it reads the boxes of every boat
// label (remote rower and ghost chips) and of the place caption, the demo
// notice, the race standings and the minimap card, and asserts:
//   FR1 no label box intersects any of those boxes,
//   FR2 no place caption while the start is called ("Attention"),
//   #1582 no label box meets the race call, start lights or start panel, and
//   none sticks out above the 3D view.
// The spec drives a frame per animation frame (test mode does not free-run
// the engine), so the boats really move. Shots of the frames with a caption showing go to UX16_OUT
// (default tmp/ux16-shots/, ignored by git).
//
// It needs a hardware WebGPU adapter and skips without one. Run it with
//   PW_LOCAL_CHROME=<chrome.exe> VISUAL_HEADFUL=1 npx playwright test \
//     --config=playwright/playwright.config.visual.ts ux16-race-labels
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from '../../fixtures/crash-watch';
import { installRideHarness, pinGpuGovernor, pinTier, waitForRideOutcome } from '../helpers/engineRide';

test.use({
  channel: 'chrome',
  headless: process.env['VISUAL_HEADFUL'] === '1' ? false : undefined,
  launchOptions: {
    ...(process.env['PW_LOCAL_CHROME'] ? { executablePath: process.env['PW_LOCAL_CHROME'] } : {}),
    // Vulkan/ANGLE only on Linux: Windows has no Vulkan ICD and Dawn ignores ANGLE.
    args: [
      '--enable-unsafe-webgpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      ...(process.platform === 'linux' ? ['--enable-features=Vulkan', '--use-angle=vulkan'] : []),
    ],
  },
});

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const OUT = process.env['UX16_OUT'] ?? path.join(ROOT, 'tmp', 'ux16-shots');

interface Box {
  kind: string;
  text: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
}
interface Sample {
  t: number;
  call: string;
  labels: Box[];
  hud: Box[];
  viewTop: number;
}

const click = (page: Page, selector: string) =>
  page.evaluate((s) => (document.querySelector(s) as HTMLElement | null)?.click(), selector);

const sample = (page: Page, t: number): Promise<Sample> =>
  page.evaluate((t) => {
    const boxes = (selector: string): Box[] =>
      Array.from(document.querySelectorAll<HTMLElement>(selector))
        .filter((el) => {
          const s = getComputedStyle(el);
          return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.05;
        })
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { kind: el.className.split(' ')[0] ?? '', text: (el.textContent ?? '').trim().slice(0, 40), left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        })
        .filter((b) => b.right > b.left && b.bottom > b.top);
    return {
      t,
      call: (document.querySelector('[data-testid="race-call"]')?.textContent ?? '').trim(),
      labels: boxes('.remote-rower-label, .ghost-label'),
      viewTop: document.querySelector('.rower3d-canvas-container')?.getBoundingClientRect().top ?? 0,
      hud: boxes('.place-caption, .activity-demo-badge, .race-standings, .activity-map-overlay, .race-call, .race-light, .race-start-panel, .race-notice'),
    };
  }, t);

const overlaps = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

for (const camera of ['chase', 'side'] as const) {
  test(`#1524 (UX-16) boat labels stay clear of the HUD in a race (${camera} camera, 1024 x 768)`, async ({ page }) => {
    test.setTimeout(720_000);
    const out = path.join(OUT, camera);
    fs.mkdirSync(out, { recursive: true });
    await page.setViewportSize({ width: 1024, height: 768 });
    await installRideHarness(page);
    await pinGpuGovernor(page);
    await pinTier(page, 'medium');
    await page.addInitScript((c) => localStorage.setItem('virtualrow:camera-view', c), camera);

    await page.goto('./');
    await page.waitForSelector('.route-map-info-overlay h2', { timeout: 15_000 });
    await click(page, '.btn-debug-toggle');
    await expect(page.locator('.debug-info-panel')).toBeVisible();
    await page.locator('.multiplayer-simulator-container .simulator-header').click();
    await page.getByTestId('race-sim-kind').selectOption('regatta');
    await page.getByTestId('race-sim-crews').fill('6');
    await page.getByTestId('race-sim-distance').fill('2000');
    await page.getByTestId('race-sim-start').click();
    await page.waitForURL(/\/race\?id=/, { timeout: 15_000 });
    await click(page, '.debug-close-btn');
    await page.getByTestId('race-start').click();
    await page.waitForSelector('.btn-try-demo', { timeout: 15_000 });
    await click(page, '.btn-try-demo');
    await page.waitForURL(/\/row(\/)?$/, { timeout: 15_000 });
    const outcome = await waitForRideOutcome(page, 90_000);
    test.skip(outcome !== 'ready', 'needs a hardware WebGPU adapter (laptop GPU check)');
    // Test mode does not free-run the render loop: draw a frame on every
    // animation frame (as webgpu-frame-pacing.spec does), so the boats, our
    // own included, move and the labels follow them as they do for a rower.
    await page.evaluate(() => {
      const w = window as unknown as { __ROWER3D_FORCE_RENDER?: () => void };
      const tick = () => {
        w.__ROWER3D_FORCE_RENDER?.();
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });

    const samples: Sample[] = [];
    const clashes: string[] = [];
    let captionShots = 0;
    const started = Date.now();
    // Sample once a second until the finish banner shows (a 2 km race, ~8 minutes at most).
    while (Date.now() - started < 600_000) {
      const s = await sample(page, Math.round((Date.now() - started) / 1000));
      samples.push(s);
      for (const l of s.labels) for (const h of s.hud) if (overlaps(l, h)) clashes.push(`t=${s.t}s ${l.kind} "${l.text}" over ${h.kind} "${h.text}"`);
      for (const l of s.labels) if (l.top < s.viewTop - 0.5) clashes.push(`t=${s.t}s ${l.kind} "${l.text}" above the view (${Math.round(l.top)} < ${Math.round(s.viewTop)})`);
      const caption = s.hud.some((h) => h.kind === 'place-caption');
      if (caption && /Attention/i.test(s.call)) clashes.push(`t=${s.t}s place caption shown during "${s.call}"`);
      if (caption && captionShots < 6) {
        captionShots += 1;
        await page.screenshot({ path: path.join(out, `caption-${String(s.t).padStart(3, '0')}s.jpg`), type: 'jpeg', quality: 72 });
      }
      if (s.t % 30 === 0) await page.screenshot({ path: path.join(out, `t-${String(s.t).padStart(3, '0')}s.jpg`), type: 'jpeg', quality: 72 });
      if (await page.getByTestId('finish-banner').isVisible()) break;
      await page.waitForTimeout(1000);
    }
    fs.writeFileSync(path.join(out, 'samples.json'), JSON.stringify(samples, null, 1));
    const withLabels = samples.filter((s) => s.labels.length > 0).length;
    const withCaption = samples.filter((s) => s.hud.some((h) => h.kind === 'place-caption')).length;
    console.log(`[ux16 ${camera}] samples=${samples.length} withLabels=${withLabels} withCaption=${withCaption} clashes=${clashes.length}`);
    expect(withLabels, 'boat labels were drawn during the race').toBeGreaterThan(0);
    // The labels follow moving boats: their gaps change over the race.
    const gaps = new Set(samples.flatMap((s) => s.labels.map((l) => l.text)));
    expect(gaps.size, `label texts seen: ${[...gaps].slice(0, 8).join(', ')}`).toBeGreaterThan(5);
    expect(clashes, clashes.slice(0, 10).join('\n')).toEqual([]);
  });
}
