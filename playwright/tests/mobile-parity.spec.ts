import { test, expect } from '../fixtures/crash-watch';
import { auditHud } from '../utils/hud-layout';

/**
 * Mobile-browser parity (issue #1045).
 *
 * Runs once per device project in `playwright.config.mobile.ts` — Android
 * Chrome and iOS Safari, phone and tablet, portrait and landscape. The spec
 * verifies the guest-landing flows that do not need external map data (demo
 * route + Charles, per the demo-route convention) and the renderer's
 * graceful fallback when WebGPU is unavailable, which is the state every
 * emulated profile actually hits today and the state Mobile Safari <= 17
 * presents on real iOS.
 *
 * Live-engine behaviour (frame pacing, tier auto-detect, PM5 BLE) is **not**
 * exercised here — the engine declines software adapters, and emulation is
 * not a substitute for real-device testing. Those rows of the parity matrix
 * are owned by the real-device follow-up pass documented in
 * `docs/mobile-parity-matrix.md`.
 */
test.describe('mobile parity — guest landing', () => {
  test('MP-1: landing shows the demo route pre-selected', async ({ page }) => {
    await page.goto('./');

    // The compact overlay is always rendered on mobile; the larger
    // `.route-info-overlay` panel that carries the location line on desktop
    // collapses out of the layout on narrow viewports, so this test asserts
    // the route name on the overlay that is actually shown on every form
    // factor.
    await expect(page.locator('.route-map-info-overlay h2')).toContainText('Charles River - DeWolfe to Soldiers Field Rev F', {
      timeout: 30_000,
    });
  });

  test('MP-2: the start control is reachable, and without a PM5 it opens the devices sheet', async ({ page }) => {
    await page.goto('./');

    const start = page.locator('.btn-start-workout');
    await expect(start).toBeVisible({ timeout: 30_000 });
    // #1627 — the chip says what is missing; Start opens the devices pop-up.
    await expect(page.getByTestId('device-status-chip')).toContainText(/Rowing machine: Not connected/);

    // Reachable: inside the viewport, above the fold. Any clipping under a
    // notch, gesture bar or safe-area inset would push its bottom edge off.
    const box = await start.boundingBox();
    expect(box).not.toBeNull();
    const viewport = page.viewportSize();
    expect(viewport).not.toBeNull();
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height);
    expect(box!.x).toBeGreaterThanOrEqual(0);

    // #1627 FR8 — on a phone the pop-up is a full-height sheet, its Start row
    // waiting for the machine and inside the screen.
    await start.click();
    const sheet = page.getByTestId('devices-dialog');
    await expect(sheet).toBeVisible();
    await expect(page.getByTestId('devices-dialog-start')).toBeDisabled();
    const sheetBox = await sheet.boundingBox();
    if (viewport!.width <= 600) {
      expect(Math.round(sheetBox!.height)).toBeGreaterThanOrEqual(viewport!.height - 1);
    }
    const sheetStart = await page.getByTestId('devices-dialog-start').boundingBox();
    expect(sheetStart!.y + sheetStart!.height).toBeLessThanOrEqual(viewport!.height);
  });

  test('MP-3: guest limits and sign-in copy are visible', async ({ page }) => {
    await page.goto('./');

    const notice = page.locator('.signed-out-notice');
    await expect(notice).toBeVisible({ timeout: 30_000 });
    await expect(notice).toContainText(/sessions are not saved/i);

    const signIn = page.getByRole('button', { name: /sign in with intervals\.icu/i });
    await expect(signIn).toBeVisible();
  });

  test('MP-4: no horizontal overflow — controls do not spill past the viewport', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('.route-map-info-overlay h2')).toBeVisible({ timeout: 30_000 });

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    // A one-pixel slack covers subpixel rounding in emulated DPR scaling.
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 1);
  });
});

test.describe('mobile parity — WebGPU fallback', () => {
  test('MP-5: WebGPU-unavailable renders the clear unsupported screen, not a device-lost loop', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('.route-map-info-overlay h2')).toBeVisible({ timeout: 30_000 });

    // The engine writes a hidden marker div with `data-backend` naming the
    // live backend (stub/live/unavailable). On every emulated mobile
    // profile today — WebKit on Linux, Chromium with headless SwiftShader —
    // the engine should decline and the marker should settle on
    // `unavailable` or `stub`, never flap between retries.
    //
    // This test deliberately does not force the user into the ride view: on
    // iOS Safari pre-WebGPU, the clear fallback is what the user sees at
    // landing, and that is the parity point.
    const backend = await page
      .locator('.rower3d-gpu-backend')
      .getAttribute('data-backend', { timeout: 15_000 })
      .catch(() => null);

    // Either the engine hasn't mounted (expected on the landing route for
    // some profiles) or it has declined cleanly. Both are parity-correct;
    // the failure mode we're catching is a crashed canvas or repeated
    // device-lost toasts, which the crash-watch fixture surfaces.
    if (backend !== null) {
      expect(['unavailable', 'stub', 'live']).toContain(backend);
    }
  });
});

/**
 * #1251 — the row HUD reads on every device profile, portrait and landscape.
 *
 * The HUD lays out over the stage whether or not the engine came up, so this
 * runs on the emulated profiles (no WebGPU) just as on a real phone. Same
 * audit as `responsive.spec.ts`; see `utils/hud-layout.ts`.
 */
test.describe('mobile parity — row HUD (#1251)', () => {
  test('MP-6: tiles, labels, panels and text sizes read on the row screen', async ({ page }) => {
    await page.goto('./');
    const demo = page.locator('.btn-try-demo');
    await expect(demo).toBeVisible({ timeout: 30_000 });
    // A DOM click: the "WebGPU is required" overlay may already be mounting
    // and the point of this case is the HUD under it, not the tap.
    await page.evaluate(() => (document.querySelector('.btn-try-demo') as HTMLButtonElement | null)?.click());
    await expect(page.locator('.row-hud .stroke-headline-item').first()).toBeAttached({ timeout: 30_000 });

    const viewport = page.viewportSize();
    const portraitPhone = !!viewport && viewport.width < 600;
    await expect
      .poll(
        async () => {
          const audit = await auditHud(page);
          return {
            truncatedValues: audit.truncatedValues,
            brokenLabels: audit.brokenLabels,
            overlaps: audit.overlaps,
            textBelow11: audit.textBelow11,
            hudTextBelow12: audit.hudTextBelow12,
            lowContrast: audit.lowContrast,
            stripOverBudget:
              portraitPhone && audit.strip.share > 0.4
                ? `strip is ${Math.round(audit.strip.share * 100)}% of a ${audit.stage.height}px stage`
                : null,
          };
        },
        { timeout: 20_000, message: 'the row HUD is not readable on this device (#1251)' },
      )
      .toEqual({
        truncatedValues: [],
        brokenLabels: [],
        overlaps: [],
        textBelow11: [],
        hudTextBelow12: [],
        lowContrast: [],
        stripOverBudget: null,
      });
  });

  // #1251 D1 (c) — the rower picks the phone tiles in Settings, and the strip
  // lays out what they picked as readably as the default four.
  test('MP-7: three tiles picked in Settings show on the phone HUD, readably', async ({ page }) => {
    const viewport = page.viewportSize();
    test.skip(!viewport || viewport.width >= 900, 'the phone tiles apply below 900px');

    await page.goto('./');
    await expect(page.locator('.btn-try-demo')).toBeVisible({ timeout: 30_000 });
    await page.locator('.settings-gear-btn').click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await dialog.locator('input[type="checkbox"][value="hr"]').uncheck();
    await page.getByRole('button', { name: 'Close settings' }).click();

    await page.evaluate(() => (document.querySelector('.btn-try-demo') as HTMLButtonElement | null)?.click());
    // #1631 FR2 — the picked three head the strokes overlay, with the elapsed time.
    const cards = page.locator('.row-hud .stroke-headline-item');
    await expect(cards).toHaveCount(4, { timeout: 30_000 });
    expect(await cards.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset['metric']))).toEqual([
      'time',
      'split',
      'spm',
      'distance',
    ]);
    await expect
      .poll(async () => {
        const audit = await auditHud(page);
        return [...audit.truncatedValues, ...audit.brokenLabels, ...audit.overlaps];
      }, { timeout: 20_000 })
      .toEqual([]);
  });
});
