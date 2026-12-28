/**
 * #1476 D1 (maintainer, 15 Dec 2026: heading-up) — the in-row route map turns so the
 * way the rower is going points up the screen.
 *
 * Points are planar metres (x east, y north), in rowing order. The way of
 * travel is the chord from `CHORD_M` behind the rower to `CHORD_M` ahead, so
 * one kink in the line does not swing the map. The view rotates about the
 * route's bounding-box centre and fits a square that holds the route at any
 * angle, so the map turns without its scale pumping.
 */

export interface Pt {
  readonly x: number;
  readonly y: number;
}

/** Half the chord the heading is read over, metres. */
export const CHORD_M = 150;

const cumulative = (points: readonly Pt[]): number[] => {
  const out = [0];
  for (let i = 1; i < points.length; i += 1) out.push(out[i - 1]! + Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y));
  return out;
};

const pointAt = (points: readonly Pt[], cum: readonly number[], s: number): Pt => {
  const total = cum[cum.length - 1] ?? 0;
  const at = Math.max(0, Math.min(total, s));
  let i = 1;
  while (i < cum.length - 1 && cum[i]! < at) i += 1;
  const a = points[i - 1]!;
  const b = points[i]!;
  const span = cum[i]! - cum[i - 1]!;
  const t = span > 0 ? (at - cum[i - 1]!) / span : 0;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
};

/** The way of travel at `progress` (0..1 along the points), radians counter-clockwise from east. */
export const travelAngleRad = (points: readonly Pt[], progress: number): number => {
  if (points.length < 2) return Math.PI / 2;
  const cum = cumulative(points);
  const s = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0)) * (cum[cum.length - 1] ?? 0);
  const a = pointAt(points, cum, s - CHORD_M);
  const b = pointAt(points, cum, s + CHORD_M);
  return Math.hypot(b.x - a.x, b.y - a.y) > 0 ? Math.atan2(b.y - a.y, b.x - a.x) : Math.PI / 2;
};

export interface HeadingUpView {
  readonly rotate: (p: Pt) => Pt;
  readonly bounds: { minX: number; maxX: number; minY: number; maxY: number; width: number; height: number };
}

/** Rotate the map so the way of travel at `progress` points up (north on the canvas). */
export const headingUpView = (points: readonly Pt[], progress: number): HeadingUpView => {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  const cx = points.length > 0 ? (minX + maxX) / 2 : 0;
  const cy = points.length > 0 ? (minY + maxY) / 2 : 0;
  let r = 0;
  for (const p of points) r = Math.max(r, Math.hypot(p.x - cx, p.y - cy));
  const turn = Math.PI / 2 - travelAngleRad(points, progress);
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  return {
    rotate: (p) => ({ x: cx + (p.x - cx) * cos - (p.y - cy) * sin, y: cy + (p.x - cx) * sin + (p.y - cy) * cos }),
    bounds: { minX: cx - r, maxX: cx + r, minY: cy - r, maxY: cy + r, width: 2 * r, height: 2 * r },
  };
};
