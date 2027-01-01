/** Lines, boxes and angles the ground's planners share. Pure, scene metres (x, z). */
import type { ScenePoint } from '../../adapters/landscapeService';
import type { Box, Point } from '../groundPatches';
import type { Side } from './types';

/** Where along the course a point stands, and how to stand something beside the course. */
export const courseFrame = (course: readonly ScenePoint[]) => {
  const starts: number[] = [];
  let total = 0;
  course.forEach(([x, z], i) => {
    const before = course[i - 1];
    if (before) total += Math.hypot(x - before[0], z - before[1]);
    starts.push(total);
  });
  /** (x, z) `out` metres off the course on `side`, `along` metres down it, with the way inland and downstream. */
  const beside = (along: number, side: Side, out: number) => {
    let lo = 0;
    let hi = Math.max(0, course.length - 2);
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] ?? 0) <= along) lo = mid;
      else hi = mid - 1;
    }
    const a = course[lo] ?? [0, 0];
    const b = course[lo + 1] ?? a;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const dx = (b[0] - a[0]) / len;
    const dz = (b[1] - a[1]) / len;
    const t = along - (starts[lo] ?? 0);
    const sign = side === 'left' ? -1 : 1;
    const inland: Point = [-dz * sign, dx * sign];
    const down: Point = [dx, dz];
    return { x: a[0] + dx * t + inland[0] * out, z: a[1] + dz * t + inland[1] * out, inland, down };
  };
  return { beside };
};

/** Half the box's extent along unit (nx, nz). */
export const extentAlong = (box: Box, nx: number, nz: number): number => {
  const c = Math.cos(box.yaw);
  const s = Math.sin(box.yaw);
  return Math.abs(nx * c + nz * s) * box.halfAlong + Math.abs(-nx * s + nz * c) * box.halfAcross;
};

/** The yaw that turns a model's +X along (dx, dz). */
export const yawAlong = (dx: number, dz: number): number => Math.atan2(-dz, dx);

/** The yaw that turns a kit model's front (its -Z) along (dx, dz). */
export const yawFacing = (dx: number, dz: number): number => Math.atan2(-dx, -dz);

/** Metres from `from` along unit `n` to the segment a-b, or null when it misses. */
export const rayHit = (from: Point, n: Point, a: Point, b: Point): number | null => {
  const ex = b[0] - a[0];
  const ez = b[1] - a[1];
  const cross = n[0] * ez - n[1] * ex;
  if (Math.abs(cross) < 1e-6) return null;
  const px = a[0] - from[0];
  const pz = a[1] - from[1];
  const d = (px * ez - pz * ex) / cross;
  const t = (px * n[1] - pz * n[0]) / cross;
  return d > 0 && t >= 0 && t <= 1 ? d : null;
};

/** The point of the segment a-b nearest (x, z), and how far it is. */
export const closest = (x: number, z: number, [ax, az]: Point, [bx, bz]: Point): { x: number; z: number; d: number } => {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2)) : 0;
  const px = ax + dx * t;
  const pz = az + dz * t;
  return { x: px, z: pz, d: Math.hypot(x - px, z - pz) };
};

/** The line with its corners cut twice (Chaikin), its ends where they were. */
export const rounded = (line: readonly Point[]): Point[] => {
  let out = [...line];
  for (let pass = 0; pass < 2; pass += 1) {
    const [first] = out;
    const last = out[out.length - 1];
    if (!first || !last || out.length < 3) return out;
    out = [first, ...out.flatMap((b, i): Point[] => {
      const a = out[i - 1];
      return a ? [[a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]] : [];
    }), last];
  }
  return out;
};

/** Where a line from the box's centre along unit `n` leaves it. */
export const wallPoint = (box: Box, n: Point): Point => {
  const c = Math.cos(box.yaw);
  const s = Math.sin(box.yaw);
  const u = Math.abs(n[0] * c + n[1] * s);
  const v = Math.abs(-n[0] * s + n[1] * c);
  const t = Math.min(u > 1e-6 ? box.halfAlong / u : Infinity, v > 1e-6 ? box.halfAcross / v : Infinity);
  return [box.x + n[0] * t, box.z + n[1] * t];
};

/** A box's four walls: the unit way out of each, how far it is from the centre, and half its length. */
export const wallsOf = (box: Box): readonly { readonly n: Point; readonly off: number; readonly half: number }[] => {
  const c = Math.cos(box.yaw);
  const s = Math.sin(box.yaw);
  return [
    { n: [c, s], off: box.halfAlong, half: box.halfAcross },
    { n: [-c, -s], off: box.halfAlong, half: box.halfAcross },
    { n: [-s, c], off: box.halfAcross, half: box.halfAlong },
    { n: [s, -c], off: box.halfAcross, half: box.halfAlong },
  ];
};

/** The box with `by` metres added on every side. */
export const grown = (box: Box, by: number): Box => ({ ...box, halfAlong: box.halfAlong + by, halfAcross: box.halfAcross + by });
