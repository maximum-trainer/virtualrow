/**
 * `footprint-fit` (docs/graphics-roadmap.md) — an OSM outline's box, fitted.
 *
 * `osmBuildingToSpec` turned the outline to its long axis but kept the
 * axis-aligned box's centre and read each half size as the farthest vertex
 * from it, either way. On a tilted street grid the two centres differ, so
 * the box was mirrored out past the near side: a block grew metres into
 * the house next door, which then stood half inside it. Here the box is the
 * outline's own extent along and across the axis, centred on it. Pure.
 */

export interface FittedBox {
  readonly x: number;
  readonly z: number;
  readonly halfWidth: number;
  readonly halfDepth: number;
}

/**
 * The outline's best box: the least-area box over its own edge directions
 * (exact for a rectangle, a wall's line for an L), turned so `halfWidth` is
 * the long side, as `BuildingSpec.yaw` reads.
 */
export const fitFootprint = (points: readonly (readonly [number, number])[]): FittedBox & { readonly yaw: number } => {
  let best = { ...orientedBox(points, 0), yaw: 0 };
  let bestArea = best.halfWidth * best.halfDepth;
  for (let a = 0, b = points.length - 1; a < points.length; b = a++) {
    const dx = points[a]![0] - points[b]![0];
    const dz = points[a]![1] - points[b]![1];
    if (dx * dx + dz * dz < 1e-6) continue;
    const yaw = Math.atan2(dz, dx);
    const box = orientedBox(points, yaw);
    const area = box.halfWidth * box.halfDepth;
    if (area < bestArea - 1e-9) {
      best = { ...box, yaw };
      bestArea = area;
    }
  }
  const turned = best.halfDepth > best.halfWidth ? { ...best, halfWidth: best.halfDepth, halfDepth: best.halfWidth, yaw: best.yaw + Math.PI / 2 } : best;
  // One yaw per line: (-pi/2, pi/2].
  let yaw = turned.yaw;
  while (yaw > Math.PI / 2) yaw -= Math.PI;
  while (yaw <= -Math.PI / 2) yaw += Math.PI;
  return { ...turned, yaw };
};

/** The smallest box at `yaw` (radians against +X) holding every point. */
export const orientedBox = (points: readonly (readonly [number, number])[], yaw: number): FittedBox => {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  let uMin = Infinity;
  let uMax = -Infinity;
  let vMin = Infinity;
  let vMax = -Infinity;
  for (const [x, z] of points) {
    const u = cos * x + sin * z;
    const v = -sin * x + cos * z;
    if (u < uMin) uMin = u;
    if (u > uMax) uMax = u;
    if (v < vMin) vMin = v;
    if (v > vMax) vMax = v;
  }
  const uc = (uMin + uMax) / 2;
  const vc = (vMin + vMax) / 2;
  return { x: cos * uc - sin * vc, z: sin * uc + cos * vc, halfWidth: (uMax - uMin) / 2, halfDepth: (vMax - vMin) / 2 };
};

/**
 * A box the overlap pass reads and trims: centre, yaw (u axis), half sizes
 * along u (`halfWidth`) and v (`halfDepth`). `BuildingSpec` is one.
 */
export interface TrimBox {
  x: number;
  z: number;
  halfWidth: number;
  halfDepth: number;
  yaw?: number | undefined;
}

/** A trim may keep no less than this share of the side it cuts. */
export const TRIM_KEEP_MIN = 0.6;
/** Overlap (m) under which two boxes count as touching. */
export const TOUCH_M = 0.3;
/** A building this small (m²) is dropped, not trimmed round, where it overlaps. */
export const SHED_M2 = 25;
const GRID_M = 64;

const cornersOf = (b: TrimBox): [number, number][] => {
  const c = Math.cos(b.yaw ?? 0);
  const s = Math.sin(b.yaw ?? 0);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [b.x + c * i! * b.halfWidth - s * j! * b.halfDepth, b.z + s * i! * b.halfWidth + c * j! * b.halfDepth]);
};

/** `b`'s extent on `a`'s u and v axes, about `a`'s centre. */
const extentOn = (a: TrimBox, b: TrimBox): [number, number, number, number] => {
  const c = Math.cos(a.yaw ?? 0);
  const s = Math.sin(a.yaw ?? 0);
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  for (const [x, z] of cornersOf(b)) {
    const u = c * (x - a.x) + s * (z - a.z);
    const v = -s * (x - a.x) + c * (z - a.z);
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
    v0 = Math.min(v0, v);
    v1 = Math.max(v1, v);
  }
  return [u0, u1, v0, v1];
};

/** Re-centre `a` to span [u0, u1] x [v0, v1] in its own frame. */
const reshape = (a: TrimBox, u0: number, u1: number, v0: number, v1: number): void => {
  const c = Math.cos(a.yaw ?? 0);
  const s = Math.sin(a.yaw ?? 0);
  const uc = (u0 + u1) / 2;
  const vc = (v0 + v1) / 2;
  a.x += c * uc - s * vc;
  a.z += s * uc + c * vc;
  a.halfWidth = (u1 - u0) / 2;
  a.halfDepth = (v1 - v0) / 2;
};

/**
 * Overlapping boxes resolved, largest first: a smaller box cutting into a
 * larger trims the larger back to it on the side that keeps most (no less
 * than {@link TRIM_KEEP_MIN}); failing that the smaller is dropped where it
 * stands half or more inside, and a shed wherever it overlaps. Returns the
 * kept boxes (copies, in input order). Pure.
 */
export const trimOverlaps = <T extends TrimBox>(boxes: readonly T[]): T[] => {
  const order = boxes.map((_, i) => i).sort((i, j) => boxes[j]!.halfWidth * boxes[j]!.halfDepth - boxes[i]!.halfWidth * boxes[i]!.halfDepth);
  const kept: (T | null)[] = boxes.map(() => null);
  const grid = new Map<string, number[]>();
  const cellsOf = (b: TrimBox): string[] => {
    const r = Math.hypot(b.halfWidth, b.halfDepth);
    const out: string[] = [];
    for (let gx = Math.floor((b.x - r) / GRID_M); gx <= Math.floor((b.x + r) / GRID_M); gx += 1)
      for (let gz = Math.floor((b.z - r) / GRID_M); gz <= Math.floor((b.z + r) / GRID_M); gz += 1) out.push(`${gx},${gz}`);
    return out;
  };
  for (const i of order) {
    const b = { ...boxes[i]! };
    const areaB = 4 * b.halfWidth * b.halfDepth;
    let drop = false;
    const seen = new Set<number>();
    for (const cell of cellsOf(b)) {
      for (const k of grid.get(cell) ?? []) {
        if (seen.has(k) || drop) continue;
        seen.add(k);
        const a = kept[k]!;
        const [u0, u1, v0, v1] = extentOn(a, b);
        const ou = Math.min(a.halfWidth, u1) - Math.max(-a.halfWidth, u0);
        const ov = Math.min(a.halfDepth, v1) - Math.max(-a.halfDepth, v0);
        if (ou <= TOUCH_M || ov <= TOUCH_M) continue;
        // `b` against `a` the other way round too (rotated boxes): no overlap on b's own axes, none at all.
        const [bu0, bu1, bv0, bv1] = extentOn(b, a);
        if (Math.min(b.halfWidth, bu1) - Math.max(-b.halfWidth, bu0) <= TOUCH_M || Math.min(b.halfDepth, bv1) - Math.max(-b.halfDepth, bv0) <= TOUCH_M) continue;
        if (areaB < SHED_M2) {
          drop = true;
          continue;
        }
        const W = a.halfWidth;
        const D = a.halfDepth;
        // Cut a's +u end back to u0, its -u end to u1, and so on: the share of that side kept.
        const cuts: [number, () => void][] = [
          [(u0 + W) / (2 * W), () => reshape(a, -W, u0, -D, D)],
          [(W - u1) / (2 * W), () => reshape(a, u1, W, -D, D)],
          [(v0 + D) / (2 * D), () => reshape(a, -W, W, -D, v0)],
          [(D - v1) / (2 * D), () => reshape(a, -W, W, v1, D)],
        ];
        const best = cuts.reduce((p, q) => (q[0] > p[0] ? q : p));
        if (best[0] >= TRIM_KEEP_MIN) best[1]();
        else if (ou * ov >= 0.5 * areaB) drop = true;
      }
    }
    if (drop) continue;
    kept[i] = b;
    for (const cell of cellsOf(b)) grid.set(cell, [...(grid.get(cell) ?? []), i]);
  }
  return kept.filter((b): b is T => b !== null);
};
