import type { Page } from '@playwright/test';

/**
 * #1251 — what a rower can actually read on the row screen.
 *
 * `responsive.spec.ts` used to check that every metric tile was inside the
 * viewport and that the controls were tappable. A 45 px tile with its label
 * running one letter per line and its value cut to `2..` passed both. This
 * measures the things that went wrong instead: values that do not fit their
 * tile, labels broken inside a word, HUD panels drawn over each other, how
 * much of the stage the strip takes, and text below the size floors.
 *
 * Everything runs in one `page.evaluate` so the numbers describe one layout,
 * not a layout that moved between two reads. No pixels are read, so it works
 * without a GPU (the cloud and the emulated mobile profiles have none, and the
 * HUD lays out the same under the "WebGPU is required" overlay).
 */

/** The panels drawn over the stage that must not overlap each other (FR2). */
export const HUD_PANEL_SELECTORS = {
  // #1631 — the numbers head the strokes overlay; the strip is the Pause / End bar.
  strokePanel: '.row-hud-stroke-panel',
  controls: '.row-hud .activity-controls',
  workoutBlock: '.workout-block-panel',
  cornerActions: '.row-hud-actions',
  minimap: '.activity-map-overlay .route-map-container',
  attribution: '.landscape-attribution',
  demoChip: '.activity-demo-badge',
  ghostGap: '.row-hud-gap',
  lap: '.row-hud-lap',
  cameraButton: '.activity-route-stage .btn-camera-view',
} as const;

/**
 * The brightest water the strip has been measured over (#344): the demo
 * route's sunlit river, rgb(226,225,223). Panels are composited over this
 * rather than over a canvas readback so the check needs no GPU.
 */
export const BRIGHTEST_WATER: readonly [number, number, number] = [226, 225, 223];

export interface HudAudit {
  stage: { width: number; height: number };
  strip: { height: number; share: number };
  /** Metric tiles whose value is cut off (the `2..` of #1251). */
  truncatedValues: string[];
  /** Labels with a word broken across lines, and labels on more than two lines. */
  brokenLabels: string[];
  /** Pairs of HUD panels whose boxes intersect. */
  overlaps: string[];
  /** Visible text anywhere on the page below the 11 px floor (#195). */
  textBelow11: string[];
  /** Visible text on the stage below the 12 px HUD floor (#1251 D3). */
  hudTextBelow12: string[];
  /** HUD text that does not clear 4.5:1 over the brightest water (FR5). */
  lowContrast: string[];
}

export async function auditHud(page: Page): Promise<HudAudit> {
  return page.evaluate(
    ({ panels, water }) => {
      const visible = (el: Element): boolean => {
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        if (parseFloat(style.opacity) === 0) return false;
        const r = el.getBoundingClientRect();
        // More than a pixel: `.sr-only` text is a clipped 1x1 box nobody sees.
        return r.width > 1 && r.height > 1;
      };
      const describe = (el: Element) =>
        `${el.tagName.toLowerCase()}.${String((el as HTMLElement).className).split(' ').join('.')}`;

      const stageEl = document.querySelector('.activity-route-stage')!;
      const stage = stageEl.getBoundingClientRect();
      // #1631 — the bottom band: the Pause / End bar, and on a phone the
      // strokes sheet resting on it (a top-left overlay is not part of it).
      const stripRect = document.querySelector('.row-hud-strip')?.getBoundingClientRect();
      const sheetRect = document.querySelector('.row-hud-stroke-panel')?.getBoundingClientRect();
      const sheetIsBottom = !!sheetRect && sheetRect.height > 0 && (sheetRect.top + sheetRect.bottom) / 2 >= stage.top + stage.height / 2;
      const bandTop = Math.min(stripRect?.top ?? stage.bottom, sheetIsBottom ? sheetRect.top : stage.bottom);

      // --- values that do not fit -----------------------------------------
      const truncatedValues: string[] = [];
      for (const card of Array.from(document.querySelectorAll('.row-hud .stroke-headline-item'))) {
        const value = card.querySelector('.stroke-headline-value') as HTMLElement | null;
        if (!value || !visible(card)) continue;
        if (value.scrollWidth > value.clientWidth + 1) {
          truncatedValues.push(
            `${(card as HTMLElement).dataset['metric']}: "${value.textContent}" needs ${value.scrollWidth}px, has ${value.clientWidth}px`,
          );
        }
      }

      // --- labels broken inside a word, or on more than two lines ---------
      // One rect per character: a word whose characters sit on two line tops
      // was broken; more than two distinct tops is more than two lines.
      const brokenLabels: string[] = [];
      for (const label of Array.from(document.querySelectorAll('.row-hud .stroke-headline-label'))) {
        if (!visible(label)) continue;
        const text = label.firstChild;
        if (!text || text.nodeType !== Node.TEXT_NODE) continue;
        const content = text.textContent ?? '';
        const range = document.createRange();
        const tops: number[] = [];
        for (let i = 0; i < content.length; i++) {
          range.setStart(text, i);
          range.setEnd(text, i + 1);
          const rects = range.getClientRects();
          tops.push(rects.length > 0 ? Math.round(rects[0]!.top) : NaN);
        }
        const lines = new Set(tops.filter((t, i) => !Number.isNaN(t) && content[i] !== ' '));
        let brokenWord = '';
        let start = 0;
        for (let i = 0; i <= content.length; i++) {
          if (i === content.length || content[i] === ' ') {
            const wordTops = new Set(tops.slice(start, i).filter((t) => !Number.isNaN(t)));
            if (wordTops.size > 1) brokenWord = content.slice(start, i);
            start = i + 1;
          }
        }
        if (brokenWord) brokenLabels.push(`"${content}" breaks inside "${brokenWord}"`);
        else if (lines.size > 2) brokenLabels.push(`"${content}" runs to ${lines.size} lines`);
      }

      // --- panels on top of each other ------------------------------------
      const boxes: { name: string; el: Element; r: DOMRect }[] = [];
      for (const [name, selector] of Object.entries(panels)) {
        for (const el of Array.from(document.querySelectorAll(selector))) {
          if (visible(el)) boxes.push({ name, el, r: el.getBoundingClientRect() });
        }
      }
      const overlaps: string[] = [];
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i]!;
          const b = boxes[j]!;
          if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
          const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
          const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
          if (w > 1 && h > 1) {
            overlaps.push(`${a.name} and ${b.name} overlap by ${Math.round(w)}x${Math.round(h)}px`);
          }
        }
      }

      // --- text size floors -----------------------------------------------
      const textBelow11: string[] = [];
      const hudTextBelow12: string[] = [];
      for (const el of Array.from(document.querySelectorAll('body *'))) {
        const own = Array.from(el.childNodes)
          .filter((n) => n.nodeType === Node.TEXT_NODE)
          .map((n) => n.textContent ?? '')
          .join('')
          .trim();
        if (!own || !visible(el)) continue;
        if (el.closest('.activity-webgpu-unsupported-overlay, .debug-panel, [aria-hidden="true"]')) continue;
        const size = parseFloat(getComputedStyle(el).fontSize);
        const entry = `${describe(el)} "${own.slice(0, 24)}" at ${size}px`;
        if (size < 10.95) textBelow11.push(entry);
        else if (size < 11.95 && stageEl.contains(el)) hudTextBelow12.push(entry);
      }

      // --- contrast over the brightest water -------------------------------
      const parse = (value: string): [number, number, number, number] => {
        const p = value.match(/[\d.]+/g)?.map(Number) ?? [];
        return [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0, p[3] ?? 1];
      };
      const over = (
        fg: [number, number, number, number],
        bg: [number, number, number],
      ): [number, number, number] => [
        fg[3] * fg[0] + (1 - fg[3]) * bg[0],
        fg[3] * fg[1] + (1 - fg[3]) * bg[1],
        fg[3] * fg[2] + (1 - fg[3]) * bg[2],
      ];
      const lum = ([r, g, b]: [number, number, number]) => {
        const c = (v: number) => {
          const s = v / 255;
          return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
      };
      const ratio = (a: [number, number, number], b: [number, number, number]) => {
        const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
        return (hi + 0.05) / (lo + 0.05);
      };
      const lowContrast: string[] = [];
      const hudTextRoots = [
        '.row-hud',
        '.workout-block-panel',
        '.landscape-attribution',
        '.activity-demo-badge',
      ];
      for (const root of hudTextRoots) {
        for (const host of Array.from(document.querySelectorAll(root))) {
          for (const el of [host, ...Array.from(host.querySelectorAll('*'))]) {
            const own = Array.from(el.childNodes)
              .filter((n) => n.nodeType === Node.TEXT_NODE)
              .map((n) => n.textContent ?? '')
              .join('')
              .trim();
            if (!own || !visible(el)) continue;
            // Backgrounds from the water up to the element, innermost last. An
            // ancestor's opacity fades everything it paints, its own
            // background included, over whatever is beneath it.
            const chain: Element[] = [];
            for (let at: Element | null = el; at && at !== stageEl; at = at.parentElement) chain.unshift(at);
            let bg: [number, number, number] = [...water] as [number, number, number];
            let opacity = 1;
            for (const at of chain) {
              const style = getComputedStyle(at);
              opacity *= parseFloat(style.opacity);
              const fill = parse(style.backgroundColor);
              fill[3] *= opacity;
              bg = over(fill, bg);
            }
            // The text, faded by the same opacity, over the background it sits
            // on — whose unfaded part is what the faded layers let through.
            const fg = parse(getComputedStyle(el).color);
            fg[3] *= opacity;
            const r = ratio(over(fg, bg), bg);
            if (r < 4.5) lowContrast.push(`${describe(el)} "${own.slice(0, 24)}" at ${r.toFixed(2)}:1`);
          }
        }
      }

      const stripHeight = Math.max(0, stage.bottom - bandTop);
      return {
        stage: { width: Math.round(stage.width), height: Math.round(stage.height) },
        strip: { height: Math.round(stripHeight), share: stage.height > 0 ? stripHeight / stage.height : 1 },
        truncatedValues,
        brokenLabels,
        overlaps,
        textBelow11,
        hudTextBelow12,
        lowContrast,
      };
    },
    { panels: HUD_PANEL_SELECTORS, water: BRIGHTEST_WATER },
  );
}
