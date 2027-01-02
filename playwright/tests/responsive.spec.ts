import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Page } from '../fixtures/crash-watch';
import { expectSceneAlive } from '../utils/scene-health';
import { auditHud } from '../utils/hud-layout';

/**
 * #1251 FR1 — the most of a portrait phone's stage the strip may take. Above
 * this the boat is behind the numbers.
 */
const PHONE_STRIP_SHARE_MAX = 0.4;

/**
 * Issue #195 — the layout clips instead of degrading outside ~1280x720.
 *
 * Runs once per viewport in the config's matrix. No `mock-bluetooth.js`: this is
 * a real signed-out visitor, and the demo control is what gets us into a session
 * without hardware.
 */

/**
 * Is this element the thing a tap at its centre would actually hit?
 *
 * `toBeVisible()` is not enough — the #195 bug is elements rendered inside the
 * viewport but covered by, or clipped out of, an `overflow:hidden` ancestor, so
 * a real tap lands on the ancestor instead.
 */
async function isHitTestable(page: Page, selector: string) {
  // Scroll it into view first. The acceptance criteria allow content to be
  // reached "by scroll where needed" — what must never happen is an element
  // that no amount of scrolling can reach, which is the #195 bug: an
  // overflow:hidden ancestor with no scrollable container leaves scrollIntoView
  // a no-op and the element permanently off-screen.
  // Scroll and measure together, retrying until the element is reachable or the
  // screen has had three seconds to settle. A single fixed wait was enough on
  // most runners and not on Windows, where this reported a still-unscrolled
  // position for a control that is perfectly reachable — flaky for two releases
  // before it failed outright. Retrying the whole check, not just the position,
  // also covers an element that is briefly covered while the screen loads. A
  // genuinely unreachable element (the #195 bug: an overflow:hidden ancestor
  // with nothing scrollable) never becomes reachable, so it still fails, with
  // the last reason it gave.
  const check = (sel: string) => {
    const el = document.querySelector(sel) as HTMLElement | null;
    if (!el) return { found: false, hit: false, reason: 'not in DOM' };

    el.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });

    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return { found: true, hit: false, reason: 'zero size' };

    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight) {
      return {
        found: true,
        hit: false,
        reason: `outside viewport (centre ${Math.round(cx)},${Math.round(cy)} vs ${window.innerWidth}x${window.innerHeight})`,
      };
    }

    const top = document.elementFromPoint(cx, cy);
    const hit = !!top && (top === el || el.contains(top) || top.contains(el));
    return {
      found: true,
      hit,
      reason: hit
        ? 'ok'
        : `covered by ${top ? `${top.tagName}.${(top as HTMLElement).className}` : 'nothing'}`
          + ` (element at ${Math.round(r.top)}..${Math.round(r.bottom)})`,
    };
  };

  let result = await page.evaluate(check, selector);
  for (let attempt = 0; attempt < 12 && !result.hit; attempt++) {
    await page.waitForTimeout(250);
    result = await page.evaluate(check, selector);
  }
  return result;
}

async function expectHitTestable(page: Page, selector: string, label: string) {
  const result = await isHitTestable(page, selector);
  expect(result.found, `${label} (${selector}) should be in the DOM`).toBe(true);
  expect(result.hit, `${label} (${selector}) should be tappable — ${result.reason}`).toBe(true);
}

/**
 * Open the Routes screen (issue #219, R3).
 *
 * Below 768px the nav is behind the hamburger, so this opens that first —
 * which is also what makes the mobile nav part of the responsive matrix rather
 * than something only the desktop projects ever exercise.
 */
async function openRoutesScreen(page: Page) {
  const toggle = page.locator('.nav-toggle');
  if (await toggle.isVisible()) {
    await toggle.click();
  }
  await page.getByRole('button', { name: 'Routes', exact: true }).click();
  await expect(page.locator('.view-container--search')).toBeVisible();
}

async function startDemo(page: Page) {
  // Wait for the map canvas before clicking. It is the last thing to paint on
  // the Row screen and the thing that intercepts pointer events aimed at the
  // controls beside it, so clicking earlier spends the whole action timeout in
  // Playwright's interception retry loop on a loaded machine.
  await expect(page.locator('.map-container canvas')).toBeVisible({ timeout: 20_000 });
  await expectHitTestable(page, '.btn-try-demo', 'Try a demo row');
  // Whether the button is tappable is the assertion above, and it is the one
  // this file exists for. Delivering the click is not: `locator.click()` is
  // bound by the 10s `actionTimeout`, and on a runner drawing this scene
  // through SwiftShader the renderer's main thread is busy for longer than
  // that at a stretch, so a synthesised input waits in a queue and the click
  // times out on a perfectly reachable control. A DOM click is delivered
  // against the test timeout instead.
  await page.evaluate(() =>
    (document.querySelector('.btn-try-demo') as HTMLButtonElement | null)?.click(),
  );
  await expect(page.locator('.activity-view')).toBeVisible({ timeout: 25_000 });
  await expectSceneAlive(page, 'the responsive workout scene');
}

test.describe('responsive layout', () => {
  test('no horizontal page overflow', async ({ page }) => {
    await page.goto('./');
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(
      overflow.scrollWidth,
      `page scrolls sideways: ${overflow.scrollWidth} > ${overflow.innerWidth}`,
    ).toBeLessThanOrEqual(overflow.innerWidth + 1);
  });

  test('a sign-in error stays on screen in the header', async ({ page }) => {
    // A callback whose state no tab started: the header shows the "session
    // expired" error. On a phone the error and the sign-in button used to run
    // off the right edge beside the gear and profile buttons.
    await page.goto('./?code=stale-code&state=stale-state');
    const error = page.locator('.auth-login-error');
    await expect(error).toBeVisible();
    const offRight = await page.evaluate(() =>
      ['.header-auth', '.auth-button--signin', '.auth-login-error'].flatMap((sel) => {
        const el = document.querySelector(sel);
        const right = el ? el.getBoundingClientRect().right : 0;
        return right > window.innerWidth + 1 ? [`${sel} ends at ${Math.round(right)}px`] : [];
      }),
    );
    expect(offRight, `past the ${page.viewportSize()?.width}px screen`).toEqual([]);
  });

  test('the routes view controls are reachable', async ({ page }) => {
    await page.goto('./');

    // The primary action must be tappable, not merely rendered.
    await expectHitTestable(page, '.btn-start-workout', 'Start Workout');
    // And the demo entry point that a visitor with no hardware needs.
    await expectHitTestable(page, '.btn-try-demo', 'Try a demo row');
    // #1006 item 1 — the in-panel "Change route" button was removed. Route
    // discovery is the Routes tab, where a signed-in rower with no route
    // is sent.
  });

  test('the routes list is reachable on the Routes screen', async ({ page }) => {
    // The route list lives on its own screen now (issue #219, R3). The import
    // and search sections above it stay gated on sign-in, so the auth-feature
    // surface is enabled the way the rest of the suite does it — this exercises
    // the whole screen's layout at each viewport, not just the list.
    await page.addInitScript(() => {
      (window as unknown as { __PLAYWRIGHT_TESTING?: boolean }).__PLAYWRIGHT_TESTING = true;
    });
    await page.goto('./');
    await openRoutesScreen(page);

    // #505 Phase 3 — the Routes screen is map-primary by default. On laptop
    // and wider the drawer is pinned open alongside the map, so list and
    // header are visible together; on narrower viewports the drawer slides
    // over the content, so the list and the header are reachable in turn —
    // open the drawer to tap the list, close it to tap the header's toggle.
    // (#1520 UX-12 FR3: Routes is a top-level tab, so it has no back link.)
    const drawerToggle = page.getByTestId('routes-drawer-toggle');
    const hasDrawer = (await drawerToggle.count()) > 0;
    if (hasDrawer && (await drawerToggle.getAttribute('aria-expanded')) === 'false') {
      await drawerToggle.click();
    }
    await expectHitTestable(page, '.route-item', 'first route in the list');

    if (hasDrawer && (await drawerToggle.getAttribute('aria-expanded')) === 'true') {
      // Below the laptop breakpoint (900px) the drawer is a fixed overlay that
      // covers the header while open. Close it to expose the header. On wider
      // viewports the drawer stays inline, so leave it open and this is a no-op.
      const vp = page.viewportSize();
      if (vp && vp.width < 900) await drawerToggle.click();
    }
    if (hasDrawer) await expectHitTestable(page, '[data-testid="routes-drawer-toggle"]', 'list toggle');
  });

  test('the device status is one compact chip, not a sidebar', async ({ page }, testInfo) => {
    // #1627 FR3 (D3) — the device strips of #219 R5 are gone; one chip under
    // Start says how the machine and the strap stand and opens the pop-up.
    test.skip(
      !['laptop', 'desktop'].includes(testInfo.project.name),
      'chip geometry is specified at laptop and above',
    );
    await page.goto('./');
    await expect(page.locator('.routes-devices-row, .app-sidebar .device-panel')).toHaveCount(0);
    const chip = page.getByTestId('device-status-chip');
    await expect(chip).toBeVisible();
    const box = (await chip.boundingBox())!;
    expect(box.height, `chip is ${Math.round(box.height)}px tall`).toBeLessThanOrEqual(80);
  });

  test('the stage takes the majority of the main panel', async ({ page }, testInfo) => {
    // issue #219, AC4.1/AC4.2 — the game area is the product, so it gets the
    // space the stats panel and chrome used to borrow.
    const floors: Record<string, number> = {
      desktop: 0.65,
      laptop: 0.55,
      'phone-landscape': 0.45,
    };
    const floor = floors[testInfo.project.name];
    test.skip(floor === undefined, 'stage proportion is specified at these viewports');

    await page.goto('./');
    await startDemo(page);
    await expect(page.locator('.activity-route-stage')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.btn-activity-control').first()).toBeVisible({ timeout: 20_000 });

    // Poll rather than measure once: the R3F canvas mounts lazily and the stat
    // cards grow as their values arrive, so the first frame after the stage
    // appears is not yet the settled layout.
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const main = document.querySelector('.app-main');
            const stage = document.querySelector('.activity-route-stage');
            if (!main || !stage) return 0;
            return stage.getBoundingClientRect().height / main.getBoundingClientRect().height;
          }),
        {
          timeout: 15_000,
          message: `stage never reached the ${Math.round(floor * 100)}% floor of the main panel`,
        },
      )
      .toBeGreaterThanOrEqual(floor);
  });

  test('the device chip and the devices pop-up stay inside the viewport', async ({ page }) => {
    // #1627 FR8 — at every viewport, and a full-height sheet on a phone.
    await page.goto('./');
    const chip = page.getByTestId('device-status-chip');
    await expect(chip).toBeVisible();
    const width = page.viewportSize()!.width;
    const chipBox = (await chip.boundingBox())!;
    expect(chipBox.x + chipBox.width, 'the chip overflows the right edge').toBeLessThanOrEqual(width + 1);
    await chip.click();
    const dialog = page.getByTestId('devices-dialog');
    await expect(dialog).toBeVisible();
    const box = (await dialog.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(-1);
    expect(box.x + box.width, 'the pop-up overflows the right edge').toBeLessThanOrEqual(width + 1);
    await expectHitTestable(page, '[data-testid="devices-dialog-done"]', 'devices Done');
  });

  /**
   * The row screen's controls and its numbers, at every viewport.
   *
   * The metric strip is checked here rather than in a case of its own because
   * a case of its own is a demo row of its own, at nine viewports, in the
   * heaviest file in the suite - and a demo row on a software rasteriser is
   * what the 3D specs spend their minutes on. The row is already running at
   * this point; the numbers are on the screen or they are not.
   */
  test('workout controls and metrics are reachable, and the session can be ended', async ({ page }) => {
    await page.goto('./');
    await startDemo(page);

    await expect(page.locator('.btn-activity-control').first()).toBeVisible({ timeout: 20_000 });

    // Issue #335 — the numbers are on the stage, so they are on the screen.
    //
    // They used to be in a panel below the canvas. On a phone propped against
    // an erg that panel was below the fold: a rower could see the river and
    // not the split they were rowing to. This is the assertion that would have
    // failed then and passes now - every tile inside the viewport, with the
    // page unscrolled.
    // #1631 — they head the strokes overlay now; the strip is Pause / End.
    await expect(page.locator('.row-hud .stroke-headline-item').first()).toBeVisible({
      timeout: 20_000,
    });
    const hud = await page.evaluate(() => {
      const stage = document.querySelector('.activity-route-stage')!.getBoundingClientRect();
      const cards = Array.from(document.querySelectorAll('.row-hud .stroke-headline-item'));
      const strip = document.querySelector('.row-hud-strip')?.getBoundingClientRect();
      return {
        scrollY: window.scrollY,
        labels: cards.map((c) => c.querySelector('.stroke-headline-label')?.textContent ?? ''),
        outside: cards
          .map((c) => ({
            label: c.querySelector('.stroke-headline-label')?.textContent,
            r: c.getBoundingClientRect(),
          }))
          .filter(
            ({ r }) =>
              r.top < 0 || r.bottom > window.innerHeight || r.left < 0 || r.right > window.innerWidth,
          )
          .map(({ label, r }) => `${label} at ${Math.round(r.top)}..${Math.round(r.bottom)}`),
        // On the stage, not under it - which is what "in-canvas HUD" means, and
        // what a panel below the canvas could never satisfy.
        onStage: !!strip && strip.bottom <= stage.bottom + 1 && strip.top >= stage.top - 1,
      };
    });

    expect(hud.scrollY, 'the page had to scroll before the strip was measured').toBe(0);
    expect(hud.outside, 'metric tiles fall outside the viewport').toEqual([]);
    expect(hud.onStage, 'the metric strip is not on the stage').toBe(true);
    // Four and the elapsed time on a phone, six above 900px — `rowHudPlan.ts`
    // (`headlineTiles`, #1631) owns which.
    expect(hud.labels).toHaveLength((page.viewportSize()?.width ?? 0) >= 900 ? 6 : 5);
    expect(hud.labels, 'the split is the one number that must always be there').toContain(
      'Split (/500m)',
    );

    // #1251 — and the numbers can be read, not just found. Checked on the row
    // that is already running for the same reason as the strip above. Polled:
    // the values arrive, and the panels move to make room for them, over the
    // first second or two.
    const portraitPhone = (page.viewportSize()?.width ?? 0) < 600;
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
              portraitPhone && audit.strip.share > PHONE_STRIP_SHARE_MAX
                ? `strip is ${audit.strip.height}px, ${Math.round(audit.strip.share * 100)}% of a ${audit.stage.height}px stage`
                : null,
          };
        },
        { timeout: 15_000, message: 'the row HUD is not readable at this viewport (#1251)' },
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

    await expectHitTestable(page, '.btn-end-workout', 'End Workout');
    // DOM click: the WebGL canvas can still intercept pointer events in
    // headless Chromium even though the backdrop-filter layers are gone
    // (issue #219, R1).
    await page.evaluate(() => (document.querySelector('.btn-end-workout') as HTMLButtonElement | null)?.click());

    // The summary's own actions must be reachable too.
    await expect(page.locator('.guest-summary-modal')).toBeVisible({ timeout: 20_000 });
    await expectHitTestable(page, '.btn-guest-row-again', 'Row Again');
  });

  /**
   * Issue #335 — `F` fills the screen with the row.
   *
   * Against the path iOS Safari takes, which is the one a rower on a tablet
   * propped against an erg actually gets: no Fullscreen API outside <video>, so
   * the app hides its own chrome instead. Removing `requestFullscreen` before
   * the page loads is how that device is reproduced here.
   *
   * It is also the only version of this case that does not flake. The real API
   * is granted to the focused window, and this file runs two workers against
   * one browser, so a spec that waits on `document.fullscreenElement` passes
   * alone and fails beside anything else - a stopwatch, not a test. Which
   * element the API path asks for, and what it does when the screen is taken
   * back by something it never heard from, are both in `useFullscreen.test.tsx`.
   */
  test('F fills the screen with the row', async ({ page }, testInfo) => {
    // Once, not nine times. Whether the key is wired up is not a question about
    // the viewport, and every case in this file that reaches the stage costs a
    // demo row on a software rasteriser.
    test.skip(testInfo.project.name !== 'laptop', 'fullscreen is not a per-viewport question');

    await page.addInitScript(() => {
      Reflect.deleteProperty(Element.prototype, 'requestFullscreen');
    });

    await page.goto('./');
    await startDemo(page);
    const button = page.locator('.btn-hud-fullscreen');
    await expect(button).toBeVisible({ timeout: 20_000 });
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.activity-view--fullscreen')).toHaveCount(0);

    // A real keypress. The handler is on the window, and this is the gesture a
    // rower makes.
    await page.keyboard.press('f');

    await expect(page.locator('.activity-view--fullscreen')).toHaveCount(1);
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    // The stage is the whole viewport, which is the point of the class.
    const filled = await page.evaluate(() => {
      const stage = document.querySelector('.activity-route-stage')!.getBoundingClientRect();
      return stage.width >= window.innerWidth - 1 && stage.height >= window.innerHeight - 1;
    });
    expect(filled, 'the stage did not fill the viewport').toBe(true);

    await page.keyboard.press('f');
    await expect(page.locator('.activity-view--fullscreen')).toHaveCount(0);
    await expect(button).toHaveAttribute('aria-pressed', 'false');
  });

  /**
   * Issue #344 — the numbers are the most legible thing on the screen.
   *
   * The HUD is text over a river, which is the hardest background there is:
   * the water is bright, the banks are dark, and the rower is looking at it
   * from an erg while out of breath. A contrast ratio is the only way to hold
   * that to something, and axe is the only way to check the rendered result
   * rather than the colours somebody intended.
   *
   * `color-contrast` alone, deliberately. This is the rule #344 names, and a
   * whole-page audit here would make every unrelated ticket answerable for
   * findings it did not cause - that belongs in its own gate, not smuggled in
   * behind a HUD change.
   */
  test('the HUD clears 4.5:1 over the river', async ({ page }, testInfo) => {
    // Two viewports, the two the issue names: six tiles and four. The others
    // would re-measure the same colours at a different width.
    test.skip(
      !['laptop', 'phone-portrait'].includes(testInfo.project.name),
      'contrast is specified at a wide and a narrow viewport',
    );

    // Set deliberately, as `scene-contrast.spec.ts` sets it: it is what turns
    // on `preserveDrawingBuffer`, and without that the scene's canvas reads
    // back as entirely transparent and there is nothing to measure the strip
    // against. It also swaps the GLB scull for the procedural one, which is
    // not a background this cares about - the water is.
    await page.addInitScript(() => {
      window.__PLAYWRIGHT_TESTING = true;
    });
    await page.goto('./');
    await startDemo(page);
    await expect(page.locator('.row-hud .stroke-headline-item').first()).toBeVisible({
      timeout: 20_000,
    });

    const audit = await new AxeBuilder({ page })
      .include('.row-hud')
      .withRules(['color-contrast'])
      .analyze();

    console.log(
      `[axe] violations=${audit.violations.length} incomplete=${audit.incomplete.length} ` +
        `passes=${audit.passes.flatMap((p) => p.nodes).length}`,
    );
    expect(
      audit.violations.flatMap((violation) =>
        violation.nodes.map((node) => `${node.target.join(' ')} — ${node.failureSummary ?? ''}`),
      ),
      'HUD text does not clear 4.5:1 over the scene',
    ).toEqual([]);

    // And the part axe cannot answer.
    //
    // The tiles are translucent over a WebGL canvas, and axe resolves contrast
    // by walking up the DOM for a background - it cannot see through a canvas,
    // so it returns `incomplete` for exactly the nodes that matter most and the
    // assertion above would pass over a strip that had gone unreadable. This
    // composites the tile's own background over the *brightest* pixel of the
    // scene beneath it and measures the text against that: the worst case the
    // river can present, rather than the one that happened to be on screen.
    const measureContrast = () =>
      page.evaluate(() => {
      // A complete frame before the readback. The renderer clears to a
      // transparent buffer, so a capture on its own schedule usually lands
      // between two frames and every pixel reads alpha 0 (#261).
      window.__ROWER3D_FORCE_RENDER?.();
      const parseRgb = (value: string): [number, number, number, number] => {
        const parts = value.match(/[\d.]+/g)?.map(Number) ?? [];
        return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
      };
      const over = (
        fg: [number, number, number, number],
        bg: [number, number, number],
      ): [number, number, number] => [
        fg[3] * fg[0] + (1 - fg[3]) * bg[0],
        fg[3] * fg[1] + (1 - fg[3]) * bg[1],
        fg[3] * fg[2] + (1 - fg[3]) * bg[2],
      ];
      const luminance = ([r, g, b]: [number, number, number]) => {
        const channel = (c: number) => {
          const v = c / 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
      };
      const ratio = (a: [number, number, number], b: [number, number, number]) => {
        const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
        return (hi + 0.05) / (lo + 0.05);
      };

      const source = document.querySelector('.rower3d-canvas-container canvas') as
        | HTMLCanvasElement
        | null;
      // #1631 — the numbers sit on the strokes overlay's card, over the scene.
      const strip = document.querySelector('.row-hud-stroke-panel');
      const card = document.querySelector('.row-hud .stroke-panel');
      const label = card?.querySelector('.stroke-headline-label');
      const value = card?.querySelector('.stroke-headline-value');
      if (!source || !strip || !label || !value) return null;

      // The scene as pixels. Drawn into a 2D canvas because a WebGL context's
      // own buffer is not readable after the frame it was drawn in.
      const flat = document.createElement('canvas');
      flat.width = source.width;
      flat.height = source.height;
      const ctx = flat.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(source, 0, 0);

      const canvasBox = source.getBoundingClientRect();
      const stripBox = strip.getBoundingClientRect();
      const scaleX = source.width / canvasBox.width;
      const scaleY = source.height / canvasBox.height;
      const x = Math.max(0, Math.round((stripBox.left - canvasBox.left) * scaleX));
      const y = Math.max(0, Math.round((stripBox.top - canvasBox.top) * scaleY));
      const w = Math.min(source.width - x, Math.round(stripBox.width * scaleX));
      const h = Math.min(source.height - y, Math.round(stripBox.height * scaleY));
      if (w <= 0 || h <= 0) return null;

      const { data } = ctx.getImageData(x, y, w, h);
      let brightest: [number, number, number] = [0, 0, 0];
      let brightestLuminance = -1;
      for (let i = 0; i < data.length; i += 4) {
        // A transparent pixel is the page behind the canvas, not the scene.
        if (data[i + 3] === 0) continue;
        const pixel: [number, number, number] = [data[i], data[i + 1], data[i + 2]];
        const l = luminance(pixel);
        if (l > brightestLuminance) {
          brightestLuminance = l;
          brightest = pixel;
        }
      }
      if (brightestLuminance < 0) return null;

      const tile = over(parseRgb(getComputedStyle(card!).backgroundColor), brightest);
      return {
        brightest,
        label: ratio(over(parseRgb(getComputedStyle(label).color), tile), tile),
        value: ratio(over(parseRgb(getComputedStyle(value).color), tile), tile),
      };
      });

    // Polled, because the frame the strip sits over has to have been drawn.
    await expect
      .poll(async () => (await measureContrast()) !== null, {
        timeout: 30_000,
        message: 'the scene never drew a frame under the strip to measure against',
      })
      .toBe(true);
    const measured = await measureContrast();
    expect(measured, 'the scene had no pixels to measure the strip against').not.toBeNull();
    console.log(
      `[contrast] over rgb(${measured!.brightest.join(',')}) — ` +
        `label ${measured!.label.toFixed(2)}:1 value ${measured!.value.toFixed(2)}:1`,
    );
    expect(measured!.label, 'the tile labels do not clear 4.5:1 over the brightest water').
      toBeGreaterThanOrEqual(4.5);
    expect(measured!.value, 'the tile values do not clear 4.5:1 over the brightest water').
      toBeGreaterThanOrEqual(4.5);
  });

  /**
   * Issue #344 — a rower who asked for less motion gets a still camera.
   *
   * The rig couples field of view to speed, which is the effect most likely to
   * make someone unwell and the one the setting exists to stop. `cameraTarget`
   * has honoured it since #328; what this adds is that the preference reaches
   * the rig in a running scene, rather than being a parameter nothing passes.
   */
  test('reduced motion holds the camera still', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'laptop', 'not a per-viewport question');

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => {
      // `__ROWER3D_POS` and the camera telemetry are automation scaffolding
      // behind the test flag, and the camera is what this reads.
      window.__PLAYWRIGHT_TESTING = true;
    });
    await page.goto('./');
    await startDemo(page);

    await expect
      .poll(() => page.evaluate(() => window.__ROWER3D_CAMERA?.fov ?? null), {
        timeout: 30_000,
        message: 'the camera never reported a field of view',
      })
      .not.toBeNull();

    // Five seconds of a boat that is still accelerating - which is exactly
    // when the speed coupling would open the lens if it were running.
    const seen: number[] = [];
    for (let i = 0; i < 25; i += 1) {
      const fov = await page.evaluate(() => window.__ROWER3D_CAMERA?.fov ?? null);
      if (fov !== null) seen.push(fov);
      await page.waitForTimeout(200);
    }

    expect(seen.length, 'no field of view was sampled').toBeGreaterThan(12);
    const spread = Math.max(...seen) - Math.min(...seen);
    console.log(`[reduced-motion] fov ${Math.min(...seen).toFixed(2)}..${Math.max(...seen).toFixed(2)}`);
    // A degree of slack for the portrait correction, which is a function of the
    // viewport rather than of speed and does not move while the viewport does
    // not. Uncoupled this is flat; coupled it opens by ten.
    expect(spread, 'the camera is still coupling its lens to speed').toBeLessThan(1);
  });

  test('no console errors when the viewport is resized or rotated', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto('./');
    const size = page.viewportSize()!;
    // Rotate, then step through a couple of sizes.
    await page.setViewportSize({ width: size.height, height: size.width });
    await page.waitForTimeout(600);
    await page.setViewportSize({ width: 900, height: 600 });
    await page.waitForTimeout(600);
    await page.setViewportSize(size);
    await page.waitForTimeout(600);

    expect(errors).toEqual([]);
  });

  test('interactive controls meet the 44px touch target floor', async ({ page }) => {
    // Every rendered control, not a hand-maintained list: the acceptance
    // criterion is "every interactive control", and a list only ever covers
    // the controls someone remembered (issue #195, Phase 4).
    const measure = () =>
      page.evaluate(() => {
        const bad: { tag: string; cls: string; text: string; w: number; h: number }[] = [];
        const controls = document.querySelectorAll(
          'button, [role="button"], input[type="range"], input[type="checkbox"], select',
        );
        for (const el of Array.from(controls)) {
          const r = el.getBoundingClientRect();
          // Skip anything deliberately hidden.
          if (r.width === 0 && r.height === 0) continue;
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden') continue;
          if (r.height < 44 - 0.5 || r.width < 44 - 0.5) {
            bad.push({
              tag: el.tagName,
              cls: (el as HTMLElement).className,
              text: (el.textContent ?? '').trim().slice(0, 20),
              w: Math.round(r.width),
              h: Math.round(r.height),
            });
          }
        }
        return bad;
      });

    await page.goto('./');
    expect(await measure(), 'routes view controls under 44px').toEqual([]);

    // The debug panel and the PM5 simulator inside it only exist once opened.
    await page.evaluate(() => (document.querySelector('.btn-debug-toggle') as HTMLButtonElement | null)?.click());
    await expect(page.locator('.debug-info-panel')).toBeVisible();
    expect(await measure(), 'debug panel controls under 44px').toEqual([]);
    await page.evaluate(() => (document.querySelector('.debug-close-btn') as HTMLButtonElement | null)?.click());

    await startDemo(page);
    await expect(page.locator('.btn-activity-control').first()).toBeVisible({ timeout: 20_000 });
    expect(await measure(), 'workout view controls under 44px').toEqual([]);

    await page.evaluate(() => (document.querySelector('.btn-end-workout') as HTMLButtonElement | null)?.click());
    await expect(page.locator('.guest-summary-modal')).toBeVisible({ timeout: 20_000 });
    expect(await measure(), 'summary modal controls under 44px').toEqual([]);
  });

  test('the signed-in session summary is usable at every viewport (issue #221, AC4.7)', async ({ page }) => {
    // The rest of this file is a signed-out visitor, so the guest summary is
    // what it sees. Sign in — the summary with the save controls is a taller
    // modal with a three-across stat grid, and it is the one #221 added.
    await page.addInitScript(() => {
      sessionStorage.setItem('vr_auth_user', JSON.stringify({
        id: 'i12345', name: 'Test Athlete', email: 'athlete@example.com',
      }));
      // #453 hides the demo-row CTA for a signed-in athlete on a fresh
      // browser; Playwright is the exception (FR7), so set the flag so
      // startDemo() can still find `.btn-try-demo` and drive the flow.
      (window as unknown as { __PLAYWRIGHT_TESTING?: boolean }).__PLAYWRIGHT_TESTING = true;
    });
    await page.goto('./');
    await startDemo(page);

    await page.evaluate(() => (document.querySelector('.btn-end-workout') as HTMLButtonElement | null)?.click());
    const summary = page.locator('.session-summary-modal');
    await expect(summary).toBeVisible({ timeout: 20_000 });

    // Reachable: nothing is clipped out of an overflow:hidden ancestor.
    await expectHitTestable(page, '.btn-session-download', 'Download .fit');
    await expectHitTestable(page, '.btn-session-done', 'Done');

    // The 44px touch floor, measured on the summary's own controls.
    const undersized = await summary.evaluate((modal) => {
      const bad: Array<{ cls: string; w: number; h: number }> = [];
      for (const el of Array.from(modal.querySelectorAll('button, a'))) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        if (r.height < 44 - 0.5 || r.width < 44 - 0.5) {
          bad.push({ cls: (el as HTMLElement).className, w: Math.round(r.width), h: Math.round(r.height) });
        }
      }
      return bad;
    });
    expect(undersized, 'session summary controls under 44px').toEqual([]);

    // The modal never forces the page to scroll sideways.
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth + 1);
  });

  test('no webfont is fetched', async ({ page }) => {
    // issue #219, AC1.2 — the app runs on the system stack, so the Inter
    // @import (a render-blocking request to fonts.googleapis.com for a face the
    // system already covers) is gone and must stay gone.
    const fontRequests: string[] = [];
    page.on('request', (r) => {
      // Compare the parsed host, not a substring of the whole URL
      // (CodeQL js/incomplete-url-substring-sanitization).
      const url = r.url();
      let host = '';
      try {
        host = new URL(url).hostname;
      } catch {
        // data: / blob: URLs and the like carry no font host
      }
      if (host === 'fonts.googleapis.com' || host === 'fonts.gstatic.com') {
        fontRequests.push(url);
      }
    });

    await page.goto('./');
    await expect(page.locator('.route-map-info-overlay h2')).toBeVisible();

    expect(fontRequests, `webfont requests: ${fontRequests.join(', ')}`).toEqual([]);

    const family = await page.evaluate(() => getComputedStyle(document.body).fontFamily.toLowerCase());
    expect(family).not.toContain('inter');
  });

  test('no text renders below 11px', async ({ page }) => {
    await page.goto('./');

    const tiny = await page.evaluate(() => {
      const bad: { text: string; size: string; cls: string }[] = [];
      for (const el of Array.from(document.querySelectorAll('body *'))) {
        const text = (el.textContent ?? '').trim();
        if (!text || el.children.length > 0) continue;
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        if (parseFloat(style.fontSize) < 10.5) {
          bad.push({ text: text.slice(0, 24), size: style.fontSize, cls: (el as HTMLElement).className });
        }
      }
      return bad;
    });

    expect(tiny, `text below 11px: ${JSON.stringify(tiny)}`).toEqual([]);
  });
});

/* ============================================================================
   STYLE PINNING (issue #195, Phase 0)

   The plan asks for per-viewport screenshots so "the style stays pinned while
   layout changes". Pixel snapshots are not portable here: the E2E job runs on
   ubuntu, windows and macos, Playwright keys image snapshots by platform, and
   the stage renders WebGL through SwiftShader — three sets of baselines, none
   of them stable.

   These pins assert the same acceptance criterion ("same colours, radii,
   shadows, fonts") directly and deterministically: the computed style of the
   elements that carry the design, recorded in a committed fixture. A layout
   change leaves them untouched; a restyle shows up in review as a fixture diff.

   Regenerate after an intended restyle:
     UPDATE_STYLE_PINS=1 npx playwright test --config=playwright/playwright.config.ts \
       responsive.spec.ts --project=laptop --project=desktop
   ============================================================================ */

const PINNED_PROPERTIES = [
  'backgroundColor',
  'backgroundImage',
  'color',
  'borderRadius',
  'borderColor',
  'borderWidth',
  'boxShadow',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'letterSpacing',
  'textTransform',
] as const;

const PINNED_SELECTORS = {
  routes: [
    '.app-header',
    '.app-title',
    '.nav-tab',
    '.nav-tab.active',
    '.app-main',
    '.device-status-chip',
    '.route-details-panel .route-info-overlay',
    '.route-info-overlay .meta-badge',
    '.btn-start-workout',
    '.btn-try-demo',
  ],
  // The route list and its controls moved to their own screen (issue #219, R3),
  // so they are captured after navigating rather than from the Row screen.
  routeSearch: [
    '.route-search-section',
    '.routes-list',
    '.route-item',
    '.route-item .badge',
    '.filter-btn',
    '.btn-import-route',
  ],
  workout: [
    '.activity-route-stage',
    '.stroke-headline-item',
    '.stroke-headline-label',
    '.stroke-headline-value',
    '.btn-activity-control',
    '.btn-activity-control--danger',
    '.activity-map-overlay',
  ],
  summary: [
    '.guest-summary-modal',
    '.guest-summary-route',
    '.guest-stat',
    '.guest-stat-label',
    '.guest-stat-value',
    '.btn-guest-row-again',
    '.btn-guest-exit',
  ],
} as const;

type Pins = Record<string, Record<string, Record<string, string> | null>>;

async function capturePins(page: Page, selectors: readonly string[], properties: readonly string[]) {
  return page.evaluate(
    ({ selectors, properties }) => {
      const out: Record<string, Record<string, string> | null> = {};
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (!el) {
          out[sel] = null;
          continue;
        }
        const computed = window.getComputedStyle(el);
        const props: Record<string, string> = {};
        for (const p of properties) {
          const value = computed[p as keyof CSSStyleDeclaration] as string;
          // macOS Chromium reports `BlinkMacSystemFont` as `system-ui`, and
          // quoting of multi-word families varies, so the raw string is not
          // comparable across the three E2E runners. Canonicalise it: which
          // families a rule asks for is the thing under test, not how the
          // engine spells them back.
          props[p] =
            p === 'fontFamily'
              ? value
                  .toLowerCase()
                  .replace(/["']/g, '')
                  .replace(/\bblinkmacsystemfont\b/g, 'system-ui')
                  .split(',')
                  .map((f) => f.trim())
                  .join(', ')
              : value;
        }
        out[sel] = props;
      }
      return out;
    },
    { selectors: [...selectors], properties: [...properties] },
  );
}

test.describe('visual style pins', () => {
  // Two viewports is what the acceptance criteria name, and the pins are about
  // colour/radius/shadow/font rather than layout, so the rest add no signal.
  test('colours, radii, shadows and fonts are unchanged', async ({ page }, testInfo) => {
    test.skip(
      !['laptop', 'desktop'].includes(testInfo.project.name),
      'pinned at 1366x768 and 1920x1080 only',
    );
    // The routes list is behind the auth-feature surface, as in "the routes list
    // is reachable" above; without it half the pinned selectors are absent.
    await page.addInitScript(() => {
      (window as unknown as { __PLAYWRIGHT_TESTING?: boolean }).__PLAYWRIGHT_TESTING = true;
    });
    await page.goto('./');
    await expect(page.locator('.btn-try-demo')).toBeVisible();

    // Park the cursor off every control first. `getComputedStyle` reports the
    // hover colour for whatever the pointer happens to rest on, so a pin
    // captured with the mouse anywhere near a button records `:hover` and the
    // fixture drifts the moment the layout shifts by a few pixels.
    await page.mouse.move(0, 0);

    const actual: Pins = {
      routes: await capturePins(page, PINNED_SELECTORS.routes, PINNED_PROPERTIES),
    };

    await openRoutesScreen(page);
    await expect(page.locator('.route-item').first()).toBeVisible();
    actual.routeSearch = await capturePins(page, PINNED_SELECTORS.routeSearch, PINNED_PROPERTIES);

    // The summary modal is for a guest session, which `__PLAYWRIGHT_TESTING`
    // suppresses — so the workout and summary pins come from a second page
    // without it, i.e. a real signed-out visitor.
    const visitor = await page.context().newPage();
    await visitor.setViewportSize(page.viewportSize()!);
    await visitor.goto('./');
    await visitor.locator('.btn-try-demo').click();
    await expect(visitor.locator('.activity-view')).toBeVisible({ timeout: 25_000 });
    await expect(visitor.locator('.btn-activity-control').first()).toBeVisible({ timeout: 20_000 });
    // Clicking the demo button left the pointer wherever that button was, which
    // in the activity view may be over the End Workout control.
    await visitor.mouse.move(0, 0);
    actual.workout = await capturePins(visitor, PINNED_SELECTORS.workout, PINNED_PROPERTIES);

    await visitor.evaluate(() => (document.querySelector('.btn-end-workout') as HTMLButtonElement | null)?.click());
    await expect(visitor.locator('.guest-summary-modal')).toBeVisible({ timeout: 20_000 });
    await visitor.mouse.move(0, 0);
    actual.summary = await capturePins(visitor, PINNED_SELECTORS.summary, PINNED_PROPERTIES);
    await visitor.close();

    const fixture = path.join(testInfo.project.testDir, '..', 'fixtures', `style-pins.${testInfo.project.name}.json`);
    if (process.env.UPDATE_STYLE_PINS) {
      fs.writeFileSync(fixture, `${JSON.stringify(actual, null, 2)}\n`, 'utf-8');
      test.info().annotations.push({ type: 'style-pins', description: `rewrote ${fixture}` });
      return;
    }

    const expected = JSON.parse(fs.readFileSync(fixture, 'utf-8')) as Pins;
    expect(actual, `style drifted from ${fixture} — rerun with UPDATE_STYLE_PINS=1 if intended`).toEqual(expected);
  });
});
