import type { Page } from '@playwright/test';
import { HUD_PANEL_SELECTORS } from './hud-layout';

/**
 * #1751 — the start menu and the row screen use each screen shape's space.
 *
 * DOM-only, like `hud-layout.ts`: the HUD and the start menu lay out the same
 * under the "WebGPU is required" overlay, so this runs without a GPU. The
 * boat's box comes from the row page's `__HUD_BOAT_BOX` test seam, which runs
 * the ride scene's own chase camera and projection for the current HUD
 * insets (`boatScreenBox.ts`).
 */

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The sizes the issue's acceptance criteria are checked at. */
export const LAYOUT_SIZES = [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  // The emulated iPhone 14 on its side (mobile-parity): the narrowest landscape card.
  { width: 750, height: 340 },
  { width: 1280, height: 800 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1080 },
  { width: 3440, height: 1440 },
] as const;

export const intersects = (a: Box, b: Box): boolean =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;

/** AC1 — the route name's box and the Start block's box. */
export async function startMenuBoxes(page: Page): Promise<{ name: Box; start: Box; map: Box }> {
  return page.evaluate(() => {
    const box = (selector: string) => {
      const r = document.querySelector(selector)!.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    return { name: box('.route-map-info-overlay'), start: box('.route-map-start-overlay'), map: box('.map-container') };
  });
}

/** AC2 — sideways scroll, and header controls cut off by the viewport's edges. */
export async function horizontalFit(page: Page): Promise<{ overflowPx: number; cutOff: string[] }> {
  return page.evaluate(() => {
    const cutOff: string[] = [];
    for (const el of Array.from(document.querySelectorAll('.app-header button, .app-header a, .app-header select'))) {
      const style = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (style.display === 'none' || style.visibility === 'hidden' || r.width <= 1 || r.height <= 1) continue;
      if (r.left < -1 || r.right > window.innerWidth + 1) {
        cutOff.push(`${(el.textContent ?? '').trim().slice(0, 40)} at ${Math.round(r.left)}-${Math.round(r.right)}px`);
      }
    }
    return { overflowPx: document.documentElement.scrollWidth - document.documentElement.clientWidth, cutOff };
  });
}

/** AC3 — HUD panels whose boxes cross the boat's, camera-framing off or on. */
export async function panelsOverBoat(page: Page): Promise<string[] | null> {
  return page.evaluate((panels) => {
    const boat = window.__HUD_BOAT_BOX;
    const stageEl = document.querySelector('.activity-route-stage');
    if (!boat || !stageEl) return null;
    const stage = stageEl.getBoundingClientRect();
    // The boat's box in viewport px, clipped to the stage: on a portrait
    // phone the blade tips reach past the screen's sides.
    const toViewport = (b: { left: number; top: number; right: number; bottom: number }) => ({
      left: Math.max(stage.left, stage.left + b.left),
      top: Math.max(stage.top, stage.top + b.top),
      right: Math.min(stage.right, stage.left + b.right),
      bottom: Math.min(stage.bottom, stage.top + b.bottom),
    });
    const boxes = [toViewport(boat.plain), toViewport(boat.framed)];
    const hits: string[] = [];
    for (const [name, selector] of Object.entries(panels)) {
      for (const el of Array.from(document.querySelectorAll(selector))) {
        const style = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if (style.display === 'none' || style.visibility === 'hidden' || r.width <= 1 || r.height <= 1) continue;
        for (const b of boxes) {
          const w = Math.min(r.right, b.right) - Math.max(r.left, b.left);
          const h = Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top);
          if (w > 1 && h > 1) {
            hits.push(`${name} (${Math.round(r.left)},${Math.round(r.top)})-(${Math.round(r.right)},${Math.round(r.bottom)}) covers the boat (${Math.round(b.left)},${Math.round(b.top)})-(${Math.round(b.right)},${Math.round(b.bottom)})`);
            break;
          }
        }
      }
    }
    return hits;
  }, HUD_PANEL_SELECTORS);
}

/** AC4 — the main number's font size: the first headline value (the split or the time). */
export async function mainNumberPx(page: Page): Promise<number> {
  return page.evaluate(() => {
    const values = Array.from(document.querySelectorAll('.row-hud .stroke-headline-value')).filter(
      (el) => el.getBoundingClientRect().width > 1,
    );
    return values.reduce((px, el) => Math.max(px, parseFloat(getComputedStyle(el).fontSize)), 0);
  });
}

/** AC5 — where the numbers sit: the numbers' panel box. */
export async function strokePanelBox(page: Page): Promise<Box | null> {
  return page.evaluate(() => {
    const el = document.querySelector('.row-hud-stroke-panel');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  });
}
