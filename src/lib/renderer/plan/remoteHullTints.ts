/**
 * #1421 (RR-23) FR4 — hull colours for live rowers who have not published
 * their own, chosen so no two boats in view look alike.
 *
 * Pure, GPU-free. The fallback set is RR-12's twenty race colours (every
 * pair at least 20 ΔE76 apart, `raceColours.test.ts`). Each rower starts
 * from a colour picked by their player id (so a rower keeps their colour from
 * frame to frame) and takes the first one at least `FALLBACK_HULL_MIN_DELTA_E`
 * from the local hull, every published hull and every colour already given
 * out this frame, nearest boat first. With no such colour left it takes the
 * one furthest from the rest. A published hull always wins.
 */

import { HEAD_RACE_COLOURS, hexToSrgb01 } from '../../scene/raceColours';
import { srgbToLinear } from './crewPalette';

/** Linear RGB; a fourth (alpha) channel, if any, is ignored. */
export type LinearRgb = readonly [number, number, number, ...number[]];

/** #1421 FR4 — the least ΔE76 between two hulls in view (RR-12's figure). */
export const FALLBACK_HULL_MIN_DELTA_E = 20;

type Lab = readonly [number, number, number];

/** CIELAB (D65) of a linear-RGB colour. */
export const labOfLinear = (l: LinearRgb): Lab => {
  const f = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = (0.4124 * l[0] + 0.3576 * l[1] + 0.1805 * l[2]) / 0.95047;
  const y = 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
  const z = (0.0193 * l[0] + 0.1192 * l[1] + 0.9505 * l[2]) / 1.08883;
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
};

/** ΔE76: straight-line distance in CIELAB. */
export const deltaE76 = (a: Lab, b: Lab): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The fallback hulls, linear RGB, and their CIELAB (computed once). */
export const FALLBACK_HULLS: readonly LinearRgb[] = HEAD_RACE_COLOURS.map((hex): LinearRgb => {
  const [r, g, b] = hexToSrgb01(hex);
  return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];
});
const FALLBACK_LABS: readonly Lab[] = FALLBACK_HULLS.map(labOfLinear);

/** FNV-1a over the player id: where in the fallback set a rower starts. */
const startIndex = (playerId: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < playerId.length; i += 1) {
    h ^= playerId.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % FALLBACK_HULLS.length;
};

export interface HullSlot {
  readonly playerId: string;
  /** The hull this boat is drawn in whatever happens (published, or a race colour). */
  readonly fixedHull?: LinearRgb | undefined;
}

/**
 * Write each slot's hull into `out` (same order): its fixed hull, or a
 * fallback hull clear of every other boat in view. `localHull` is the local
 * boat's own hull, when known. `out` is reused across frames.
 */
export const assignFallbackHulls = (
  slots: readonly HullSlot[],
  localHull: LinearRgb | undefined,
  out: LinearRgb[],
): LinearRgb[] => {
  const taken: Lab[] = [];
  if (localHull) taken.push(labOfLinear(localHull));
  for (const s of slots) if (s.fixedHull) taken.push(labOfLinear(s.fixedHull));
  out.length = slots.length;
  for (let i = 0; i < slots.length; i += 1) {
    const s = slots[i]!;
    if (s.fixedHull) {
      out[i] = s.fixedHull;
      continue;
    }
    const start = startIndex(s.playerId);
    let best = start;
    let bestGap = -1;
    for (let k = 0; k < FALLBACK_HULLS.length; k += 1) {
      const idx = (start + k) % FALLBACK_HULLS.length;
      const lab = FALLBACK_LABS[idx]!;
      let gap = Number.POSITIVE_INFINITY;
      for (const t of taken) gap = Math.min(gap, deltaE76(lab, t));
      if (gap >= FALLBACK_HULL_MIN_DELTA_E) {
        best = idx;
        break;
      }
      if (gap > bestGap) {
        bestGap = gap;
        best = idx;
      }
    }
    out[i] = FALLBACK_HULLS[best]!;
    taken.push(FALLBACK_LABS[best]!);
  }
  return out;
};

/** #1419 (RR-21) FR5 — a linear hull as `#RRGGBB` (the chip's border). */
export const linearRgbToHex = (l: LinearRgb): string => {
  const enc = (c: number): string => {
    const v = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
    return Math.round(Math.max(0, Math.min(1, v)) * 255)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  };
  return `#${enc(l[0])}${enc(l[1])}${enc(l[2])}`;
};
