/**
 * Watch the HUD panels drawn over the ride stage and report which part of it
 * they cover (#733 VP-15 FR1). The ride view hands the result to the engine,
 * which frames the boat in what is left.
 *
 * Re-measures when the stage or a panel resizes, when a panel is added or
 * removed (the workout block shows and hides), on window resize and on
 * fullscreen changes. Reports only when the insets or the stage height
 * actually change; the height drives the compact HUD (FR4).
 */
import { bottomStackHeight, hudInsetsFromRects, type HudInsets, type HudRect } from './rowHudPlan';

/** The panels that sit over the 3D view. Existing class names (FR5); the stroke panel (#1607 FR4). */
export const HUD_OCCLUDER_SELECTOR = '.row-hud-strip, .workout-block-panel, .row-hud-gap, .row-hud-lap, .row-hud-presence-row, .row-hud-stroke-panel';

/**
 * The panels the workout block stacks on (#1251 FR3): the strip and its chips,
 * and the presence row (Live mark, "On this route" tile, pinned rower), which
 * otherwise sat on top of the block (laptop run, 15 Dec 2026).
 */
export const HUD_BOTTOM_STACK_SELECTOR = '.row-hud-strip, .row-hud-gap, .row-hud-lap, .row-hud-presence-row';

/**
 * #1631 D4 — the strokes overlay joins the bottom stack where it is a bottom
 * sheet (a phone), not where it hangs from the top-left corner.
 */
export const HUD_BOTTOM_SHEET_SELECTOR = '.row-hud-stroke-panel';

/** The stage's size and how far up it the bottom stack reaches, in CSS px. */
export interface HudStageMetrics {
  readonly width: number;
  readonly height: number;
  readonly bottomStack: number;
  /** #1739 — the workout bar's height (0 with none), which the stack above it clears. */
  readonly hub: number;
  /** #1739 — how far up the stage the workout bar's top reaches (0 with none). */
  readonly hubReach: number;
  /** #1739 — viewport bottom minus stage bottom, for controls fixed to the viewport. */
  readonly stageToViewportFoot: number;
}

/** #1739 — the workout bar, which sits on the stage's bottom edge. */
export const HUD_HUB_SELECTOR = '.workout-block-panel';

const toRect = (el: Element): HudRect => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
};

const inBottomStackOf = (stageRect: HudRect) => {
  const mid = (stageRect.top + stageRect.bottom) / 2;
  return (p: Element): boolean => {
    if (p.matches(HUD_BOTTOM_STACK_SELECTOR)) return true;
    if (!p.matches(HUD_BOTTOM_SHEET_SELECTOR)) return false;
    const r = toRect(p);
    return (r.top + r.bottom) / 2 >= mid;
  };
};

/** The workout bar's height, and how far up the stage its top reaches. */
const hubMetrics = (stageRect: HudRect, hubs: readonly HudRect[]): { hub: number; hubReach: number } => ({
  hub: hubs.reduce((h, r) => Math.max(h, r.bottom - r.top), 0),
  hubReach: hubs.reduce((h, r) => Math.max(h, stageRect.bottom - r.top), 0),
});

/** The stage's size, its bottom stack, and (#1739) the workout bar and the viewport gap below it. */
const stageMetrics = (stageRect: HudRect, panels: readonly Element[]): HudStageMetrics => ({
  width: stageRect.right - stageRect.left,
  height: stageRect.bottom - stageRect.top,
  bottomStack: bottomStackHeight(stageRect, panels.filter(inBottomStackOf(stageRect)).map(toRect)),
  ...hubMetrics(stageRect, panels.filter((p) => p.matches(HUD_HUB_SELECTOR)).map(toRect)),
  stageToViewportFoot: window.innerHeight - stageRect.bottom,
});

export const observeHudInsets = (
  stage: HTMLElement,
  onChange: (insets: HudInsets, stage: HudStageMetrics) => void,
): (() => void) => {
  let last = '';
  let stopped = false;
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => measure());
  const watched = new Set<Element>();

  const rebind = (panels: Element[]): void => {
    if (!resize) return;
    for (const el of panels) {
      if (!watched.has(el)) {
        resize.observe(el);
        watched.add(el);
      }
    }
    for (const el of [...watched]) {
      if (el !== stage && !panels.includes(el)) {
        resize.unobserve(el);
        watched.delete(el);
      }
    }
  };

  function measure(): void {
    if (stopped) return;
    const panels = Array.from(stage.querySelectorAll(HUD_OCCLUDER_SELECTOR));
    rebind(panels);
    const stageRect = toRect(stage);
    const insets = hudInsetsFromRects(stageRect, panels.map(toRect));
    const metrics = stageMetrics(stageRect, panels);
    const key = `${insets.top},${insets.right},${insets.bottom},${insets.left},${metrics.width},${metrics.height},${metrics.bottomStack},${metrics.hub},${metrics.hubReach},${metrics.stageToViewportFoot}`;
    if (key === last) return;
    last = key;
    onChange(insets, metrics);
  }

  resize?.observe(stage);
  watched.add(stage);
  const mutations = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => measure());
  mutations?.observe(stage, { childList: true, subtree: true });
  window.addEventListener('resize', measure);
  document.addEventListener('fullscreenchange', measure);
  measure();

  return () => {
    stopped = true;
    resize?.disconnect();
    mutations?.disconnect();
    window.removeEventListener('resize', measure);
    document.removeEventListener('fullscreenchange', measure);
  };
};

/**
 * #1524 (UX-16) FR1 — the HUD boxes boat labels keep out of: the place
 * caption, the demo notice, the race standings and the minimap (with its
 * credits). Existing class names.
 */
// #1582 FR1 — and the race call, the start lights, the start panel ("Call
// the crews back") and race notices, which sit in the top centre too.
export const LABEL_EXCLUSION_SELECTOR =
  '.place-caption, .activity-demo-badge, .race-standings, .activity-map-overlay, .race-call, .race-light, .race-start-panel, .race-notice';

/**
 * Those boxes, in CSS px relative to `container`'s top-left (where the
 * label chips are positioned). Looked up within the stage that holds both.
 */
export const labelExclusionsFor = (container: Element): HudRect[] => {
  const root = container.closest('.activity-route-stage') ?? container.parentElement;
  if (!root) return [];
  const origin = container.getBoundingClientRect();
  return Array.from(root.querySelectorAll(LABEL_EXCLUSION_SELECTOR))
    .map(toRect)
    .filter((r) => r.right > r.left && r.bottom > r.top)
    .map((r) => ({ left: r.left - origin.left, top: r.top - origin.top, right: r.right - origin.left, bottom: r.bottom - origin.top }));
};

/**
 * #1582 — calls `onChange` when a box the labels keep out of mounts or
 * leaves (a place caption appearing, the race call changing). The labels are
 * otherwise re-laid only when the boats move on screen, so with the boats
 * holding still a new caption would sit over them until they next moved.
 */
export const observeLabelExclusions = (container: Element, onChange: () => void): (() => void) => {
  const root = container.closest('.activity-route-stage') ?? container.parentElement;
  if (!root || typeof MutationObserver === 'undefined') return () => undefined;
  let last: Element[] = Array.from(root.querySelectorAll(LABEL_EXCLUSION_SELECTOR));
  const observer = new MutationObserver(() => {
    const now = Array.from(root.querySelectorAll(LABEL_EXCLUSION_SELECTOR));
    if (now.length === last.length && now.every((el, i) => el === last[i])) return;
    last = now;
    onChange();
  });
  observer.observe(root, { childList: true, subtree: true });
  return () => observer.disconnect();
};
