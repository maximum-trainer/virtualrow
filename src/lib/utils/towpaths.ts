/**
 * #1146 FR3 — the towpath on each bank, every 25 m of the route.
 *
 * OSM `highway=footway|path|cycleway` ways near the route are read for the
 * bank-side figures (walkers, runners, cyclists). At each step a ray is cast
 * square to the route on each side; the nearest path segment it crosses
 * within `TOWPATH_MAX_OFFSET_METERS`, running within 45° of the route,
 * is that bank's towpath there. A path that crosses the river or heads off
 * inland is not a towpath and is ignored.
 *
 * Packed as one character a step per side, like `shoreBiomes.ts`: `-` is no
 * path; `a`..`z` a footway or path, `A`..`Z` a cycleway, at
 * `(code index) × offsetQuantumMeters` from the route line. A 10 km
 * route costs 800 bytes in the cached enrichment.
 */
import type { Coordinate } from '../types/index';
import type { OverpassElement } from '../adapters/routeEnrichmentService';
import { localProjection, pointAlong, routeLength, type Metres } from './shoreDetection';

export const TOWPATH_STEP_METERS = 25;
/**
 * The quantum of a packed offset; 26 codes reach 150 m. Wide enough for a
 * broad river rowed down the middle, such as the Charles, whose bank paths
 * sit 80-150 m off the course line.
 */
export const TOWPATH_OFFSET_QUANTUM_METERS = 6;
/** The quantum of a strip that names none: strips baked before it was carried. */
export const TOWPATH_LEGACY_QUANTUM_METERS = 3;
/** A path further than this from the route line is not the river's towpath. */
export const TOWPATH_MAX_OFFSET_METERS = 150;
/** The highway values that carry walkers and cyclists (#1146 FR3). */
export const TOWPATH_HIGHWAYS = ['footway', 'path', 'cycleway'] as const;
/** A segment more than this far off the route heading runs away from the bank. */
const MAX_HEADING_COS = Math.cos(Math.PI / 4);

export type TowpathKind = 'foot' | 'cycle';

export interface TowpathStrip {
  stepMeters: number;
  /** Metres per offset code; absent on older strips, which used {@link TOWPATH_LEGACY_QUANTUM_METERS}. */
  offsetQuantumMeters?: number;
  /** One code a step per side, from the start. */
  left: string;
  right: string;
}

export interface TowpathSample {
  /** Metres from the route line to the path. */
  offsetMeters: number;
  kind: TowpathKind;
}

const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** One step's code. */
export const encodeTowpath = (sample: TowpathSample | null, quantum = TOWPATH_OFFSET_QUANTUM_METERS): string => {
  if (!sample) return '-';
  const i = Math.max(0, Math.min(25, Math.round(sample.offsetMeters / quantum)));
  return (sample.kind === 'cycle' ? UPPER : LOWER)[i] ?? '-';
};

/** One code back to a sample; anything unknown is no path. */
export const decodeTowpath = (code: string | undefined, quantum = TOWPATH_OFFSET_QUANTUM_METERS): TowpathSample | null => {
  if (code === undefined || code.length !== 1) return null;
  const foot = LOWER.indexOf(code);
  if (foot >= 0) return { offsetMeters: foot * quantum, kind: 'foot' };
  const cycle = UPPER.indexOf(code);
  if (cycle >= 0) return { offsetMeters: cycle * quantum, kind: 'cycle' };
  return null;
};

interface PathSegment {
  a: Metres;
  b: Metres;
  kind: TowpathKind;
}

/** The footway, path and cycleway segments in an Overpass response, in local metres. */
export const towpathSegments = (
  elements: readonly OverpassElement[],
  toMetres: (c: Coordinate) => Metres,
): PathSegment[] =>
  elements.flatMap((element) => {
    const highway = element.tags?.['highway'];
    if (element.type !== 'way' || !highway || !(TOWPATH_HIGHWAYS as readonly string[]).includes(highway)) return [];
    const geometry = element.geometry ?? [];
    const kind: TowpathKind = highway === 'cycleway' ? 'cycle' : 'foot';
    const points = geometry.map((g) => toMetres({ lat: g.lat, lng: g.lon }));
    const out: PathSegment[] = [];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      if (a && b && (a.x !== b.x || a.y !== b.y)) out.push({ a, b, kind });
    }
    return out;
  });

/**
 * Where the ray from `origin` along unit `dir` first crosses a segment running
 * roughly along `heading`, within `maxDistance`; null when none does.
 */
export const nearestAlongRay = (
  origin: Metres,
  dir: Metres,
  heading: Metres,
  segments: readonly PathSegment[],
  maxDistance = TOWPATH_MAX_OFFSET_METERS,
): TowpathSample | null => {
  let best: TowpathSample | null = null;
  for (const { a, b, kind } of segments) {
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const len = Math.hypot(ex, ey);
    if (Math.abs((ex * heading.x + ey * heading.y) / len) < MAX_HEADING_COS) continue;
    // origin + dir·t = a + e·u
    const denom = dir.x * ey - dir.y * ex;
    if (Math.abs(denom) < 1e-9) continue;
    const ax = a.x - origin.x;
    const ay = a.y - origin.y;
    const t = (ax * ey - ay * ex) / denom;
    const u = (ax * dir.y - ay * dir.x) / denom;
    if (t < 0 || t > maxDistance || u < 0 || u > 1) continue;
    if (!best || t < best.offsetMeters) best = { offsetMeters: t, kind };
  }
  return best;
};

/**
 * The segments bucketed in square cells of the rays' reach, so a ray from a
 * point meets only those in the 3 × 3 cells round it (the brute force cast
 * two rays per 25 m step against every segment: ~30 ms on the demo route at
 * the ride start on dev, 2026-12-22). `near` lists them in their original
 * order, so ties resolve as before.
 */
export const towpathGrid = (segments: readonly PathSegment[], cell = TOWPATH_MAX_OFFSET_METERS) => {
  const cells = new Map<string, number[]>();
  segments.forEach(({ a, b }, index) => {
    const x0 = Math.floor(Math.min(a.x, b.x) / cell);
    const x1 = Math.floor(Math.max(a.x, b.x) / cell);
    const y0 = Math.floor(Math.min(a.y, b.y) / cell);
    const y1 = Math.floor(Math.max(a.y, b.y) / cell);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const key = `${x},${y}`;
        const list = cells.get(key);
        if (list) list.push(index);
        else cells.set(key, [index]);
      }
    }
  });
  return {
    near: (p: Metres): PathSegment[] => {
      const cx = Math.floor(p.x / cell);
      const cy = Math.floor(p.y / cell);
      const found = new Set<number>();
      for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (const i of cells.get(`${x},${y}`) ?? []) found.add(i);
      return [...found].sort((i, j) => i - j).map((i) => segments[i]!);
    },
  };
};

/** The towpath strip along `route`, from the path ways in `elements`. */
export const towpathsAlong = (
  route: readonly Coordinate[],
  elements: readonly OverpassElement[],
  options: { stepMeters?: number } = {},
): TowpathStrip => {
  const step = options.stepMeters ?? TOWPATH_STEP_METERS;
  const first = route[0];
  if (route.length < 2 || !first) return { stepMeters: step, left: '', right: '' };
  const { toMetres } = localProjection(first);
  const segments = towpathSegments(elements, toMetres);
  const grid = towpathGrid(segments);
  const points = route.map(toMetres);
  const length = routeLength(points);
  let left = '';
  let right = '';
  for (let d = 0; d <= length + 1e-6; d += step) {
    const at = Math.min(length, d + step / 2);
    const { position, heading } = pointAlong(points, at);
    // Left is the heading turned a quarter anticlockwise (as `shoreBiomesAlong`).
    const near = segments.length ? grid.near(position) : [];
    left += encodeTowpath(near.length ? nearestAlongRay(position, { x: -heading.y, y: heading.x }, heading, near) : null);
    right += encodeTowpath(near.length ? nearestAlongRay(position, { x: heading.y, y: -heading.x }, heading, near) : null);
  }
  return { stepMeters: step, offsetQuantumMeters: TOWPATH_OFFSET_QUANTUM_METERS, left, right };
};

/** The towpath a strip holds at `distanceMeters` along the route; none past either end. */
export const towpathAt = (
  strip: TowpathStrip | undefined,
  side: 'left' | 'right',
  distanceMeters: number,
): TowpathSample | null => {
  if (!strip || !(distanceMeters >= 0)) return null;
  const codes = side === 'left' ? strip.left : strip.right;
  const i = Math.floor(distanceMeters / strip.stepMeters);
  if (i >= codes.length) return null;
  return decodeTowpath(codes[i], strip.offsetQuantumMeters ?? TOWPATH_LEGACY_QUANTUM_METERS);
};

/** True when either bank has a path anywhere along the strip. */
export const hasTowpath = (strip: TowpathStrip | undefined): boolean =>
  !!strip && /[a-zA-Z]/.test(strip.left + strip.right);
