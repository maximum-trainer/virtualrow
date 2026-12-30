/**
 * `mapped-ways` — the paths, tracks, roads and car parks the map has beside
 * the water, as lines and outlines the ground can draw where they really run.
 *
 * `waterfronts.ts` keeps one path distance every 25 m of bank, enough for a
 * path that follows the shore. This keeps the ways themselves: a path that
 * leaves the bank, forks, or crosses a park, and the street behind a row of
 * houses. Only what lies within {@link WAYS_REACH_M} of the shore is kept,
 * thinned to {@link WAYS_TOLERANCE_M}, and stored as decimetre steps, so a
 * long city course costs tens of kilobytes in the cached enrichment.
 *
 * Coordinates are scene metres: x east, z south of the route's first point.
 */
import type { Coordinate } from '../types/index';
import type { OverpassElement } from '../adapters/routeEnrichmentService';
import { latLngToMeters } from './geoUtils';

/** What a way is to walk or drive on. */
export const GROUND_WAY_KINDS = ['foot', 'cycle', 'track', 'lane', 'road', 'parking'] as const;
export type GroundWayKind = (typeof GROUND_WAY_KINDS)[number];

/** A laid surface as the map tags it, gathered by look. */
export type WaySurface = 'asphalt' | 'setts' | 'slabs' | 'brick' | 'concrete';

export interface GroundWay {
  readonly kind: GroundWayKind;
  /** Asphalt, concrete or paving; false for gravel, earth and grass. */
  readonly hard: boolean;
  /** What it is laid in, where the map says so and it is not plain asphalt or gravel. */
  readonly surface?: WaySurface;
  /** A service way (an alley, a drive, a yard), which has no pavement of its own. */
  readonly service?: true;
  /** The way's own width where the map gives one, metres. */
  readonly widthM?: number;
  /** x, z of the first point, then steps, all in decimetres. */
  readonly d: readonly number[];
}

/** Ways further than this from the course's line are not kept, beyond the water's own half-width, metres. */
export const WAYS_REACH_M = 110;
/** A point this near the line between its neighbours says nothing, metres. */
export const WAYS_TOLERANCE_M = 0.6;
/** Most packed numbers kept for one course; the nearest ways stay. About 30 kB of the cached entry's 128 (`packWays`). */
export const WAYS_MAX_NUMBERS = 9000;

const FOOT = new Set(['footway', 'path', 'pedestrian', 'steps', 'bridleway']);
const LANE = new Set(['residential', 'service', 'living_street', 'unclassified', 'busway']);
const ROAD = new Set(['tertiary', 'secondary', 'primary', 'trunk', 'motorway', 'tertiary_link', 'secondary_link', 'primary_link', 'trunk_link', 'motorway_link']);
const SOFT_SURFACES = new Set(['unpaved', 'gravel', 'fine_gravel', 'compacted', 'ground', 'dirt', 'earth', 'grass', 'sand', 'mud', 'pebblestone', 'woodchips', 'grass_paver']);
const HARD_SURFACES = new Set(['asphalt', 'paved', 'concrete', 'concrete:plates', 'concrete:lanes', 'paving_stones', 'sett', 'cobblestone', 'unhewn_cobblestone', 'bricks', 'brick', 'metal', 'wood']);

/** The laid surface of a tag bag, or null where the map is silent or it is not a laid one. */
export const waySurface = (tags: Readonly<Record<string, string>> = {}): WaySurface | null => {
  // `cobblestone:flattened`, `paving_stones:30`, `concrete:plates`.
  const surface = (tags['surface'] ?? '').split(':')[0] ?? '';
  switch (surface) {
    case 'asphalt': return 'asphalt';
    case 'sett': case 'cobblestone': case 'unhewn_cobblestone': return 'setts';
    case 'paving_stones': return 'slabs';
    case 'brick': case 'bricks': return 'brick';
    case 'concrete': return 'concrete';
    default: return null;
  }
};

/** The kind of way a tag bag stands for, or null when it is none that lies on the ground. */
export const groundWayKind = (tags: Readonly<Record<string, string>> = {}): GroundWayKind | null => {
  // On a deck or below ground it is not on the bank.
  if ((tags['bridge'] ?? 'no') !== 'no' || (tags['tunnel'] ?? 'no') !== 'no' || tags['covered'] === 'yes' || tags['indoor'] === 'yes') return null;
  const layer = Number(tags['layer'] ?? 0);
  if (Number.isFinite(layer) && layer !== 0) return null;
  const highway = tags['highway'];
  if (highway === undefined) {
    const surfaceLot = tags['parking'] === undefined || tags['parking'] === 'surface';
    return tags['amenity'] === 'parking' && surfaceLot && tags['building'] === undefined ? 'parking' : null;
  }
  if (tags['footway'] === 'crossing' || tags['footway'] === 'traffic_island') return null;
  if (highway === 'cycleway') return 'cycle';
  if (highway === 'track') return 'track';
  if (FOOT.has(highway)) return 'foot';
  if (LANE.has(highway)) return 'lane';
  return ROAD.has(highway) ? 'road' : null;
};

/** Whether the way is paved: by its surface, else by what its kind usually is. */
export const isHardWay = (kind: GroundWayKind, tags: Readonly<Record<string, string>> = {}): boolean => {
  const surface = tags['surface'];
  if (surface !== undefined && (HARD_SURFACES.has(surface) || waySurface(tags) !== null)) return true;
  if (surface !== undefined && SOFT_SURFACES.has(surface)) return false;
  if (kind === 'track') return tags['tracktype'] === 'grade1';
  // An untagged `path` is a trodden one; a `footway` was built.
  return kind !== 'foot' || tags['highway'] !== 'path';
};

type Point = readonly [number, number];

const offLine = ([px, pz]: Point, [ax, az]: Point, [bx, bz]: Point): number => {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2)) : 0;
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
};

/** The line with every point left out that lies within `tolerance` of it (Douglas-Peucker). */
export const thinLine = (points: readonly Point[], tolerance: number): Point[] => {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last || points.length < 3) return [...points];
  let worst = 0;
  let at = 0;
  for (let i = 1; i < points.length - 1; i += 1) {
    const p = points[i];
    const off = p ? offLine(p, first, last) : 0;
    if (off > worst) {
      worst = off;
      at = i;
    }
  }
  if (worst <= tolerance) return [first, last];
  return [...thinLine(points.slice(0, at + 1), tolerance).slice(0, -1), ...thinLine(points.slice(at), tolerance)];
};

const DECIMETRES = 10;

export const packWay = (points: readonly Point[]): number[] => {
  let x = 0;
  let z = 0;
  return points.flatMap(([px, pz]) => {
    const nx = Math.round(px * DECIMETRES);
    const nz = Math.round(pz * DECIMETRES);
    const step = [nx - x, nz - z];
    x = nx;
    z = nz;
    return step;
  });
};

/** A packed way's points, scene metres. */
export const wayPoints = (way: Pick<GroundWay, 'd'>): [number, number][] => {
  const out: [number, number][] = [];
  let x = 0;
  let z = 0;
  for (let i = 0; i + 1 < way.d.length; i += 2) {
    x += way.d[i] ?? 0;
    z += way.d[i + 1] ?? 0;
    out.push([x / DECIMETRES, z / DECIMETRES]);
  }
  return out;
};

const SURFACES: readonly WaySurface[] = ['asphalt', 'setts', 'slabs', 'brick', 'concrete'];

/**
 * The ways as one line of text for the cached entry: `k h s f width:steps`
 * each, digits for the kind, hard, a service way, and the surface (0 for
 * none). As JSON objects their names took more room than their points.
 */
export const packWays = (ways: readonly GroundWay[]): string =>
  ways.map((w) => `${GROUND_WAY_KINDS.indexOf(w.kind)}${w.hard ? 1 : 0}${w.service ? 1 : 0}${w.surface ? SURFACES.indexOf(w.surface) + 1 : 0}${w.widthM ?? ''}:${w.d.join(',')}`).join(';');

/** What {@link packWays} packed; a way that does not read as one is left out. */
export const unpackWays = (packed: string): GroundWay[] =>
  packed.split(';').flatMap((text): GroundWay[] => {
    const [head = '', steps = ''] = text.split(':');
    const kind = GROUND_WAY_KINDS[Number(head[0])];
    const d = steps.split(',').map(Number);
    if (!kind || d.length < 4 || !d.every(Number.isFinite)) return [];
    const surface = SURFACES[Number(head[3]) - 1];
    const width = head.slice(4);
    return [{ kind, hard: head[1] === '1', ...(surface ? { surface } : {}), ...(head[2] === '1' ? { service: true as const } : {}), ...(width === '' ? {} : { widthM: Number(width) }), d }];
  });

/** Course points in square cells of `reach`, to ask how near a point is without walking the course. */
const courseCells = (course: readonly Point[], reach: number) => {
  const cells = new Map<string, Point[]>();
  course.forEach(([x, z], i) => {
    const [nx, nz] = course[i + 1] ?? [x, z];
    const steps = Math.max(1, Math.ceil(Math.hypot(nx - x, nz - z) / (reach / 4)));
    for (let k = 0; k < steps; k += 1) {
      const p: Point = [x + ((nx - x) * k) / steps, z + ((nz - z) * k) / steps];
      const key = `${Math.floor(p[0] / reach)},${Math.floor(p[1] / reach)}`;
      const list = cells.get(key);
      if (list) list.push(p);
      else cells.set(key, [p]);
    }
  });
  return (x: number, z: number): number => {
    let best = Infinity;
    const cx = Math.floor(x / reach);
    const cz = Math.floor(z / reach);
    for (let i = cx - 1; i <= cx + 1; i += 1) {
      for (let j = cz - 1; j <= cz + 1; j += 1) {
        for (const [px, pz] of cells.get(`${i},${j}`) ?? []) best = Math.min(best, Math.hypot(px - x, pz - z));
      }
    }
    return best;
  };
};

/** `points` with no step longer than `step`, so a long straight can be cut or bent part of the way along. */
export const densified = (points: readonly Point[], step: number): Point[] =>
  points.flatMap((p, i): Point[] => {
    const next = points[i + 1];
    if (!next) return [p];
    const n = Math.max(1, Math.ceil(Math.hypot(next[0] - p[0], next[1] - p[1]) / step));
    return Array.from({ length: n }, (_, k): Point => [p[0] + ((next[0] - p[0]) * k) / n, p[1] + ((next[1] - p[1]) * k) / n]);
  });

/** The ways in `elements` near `route`; `halfWidthMeters` is the water's, the furthest shore's where it varies. */
export const groundWaysAlong = (
  route: readonly Coordinate[],
  elements: readonly OverpassElement[],
  options: { halfWidthMeters?: number } = {},
): GroundWay[] => {
  const origin = route[0];
  if (!origin || route.length < 2) return [];
  const reach = WAYS_REACH_M + (options.halfWidthMeters ?? 20);
  const toScene = (lat: number, lng: number): Point => {
    const m = latLngToMeters(lat, lng, origin.lat, origin.lng);
    return [m.x, -m.y];
  };
  const nearness = courseCells(route.map((c) => toScene(c.lat, c.lng)), reach);
  const kept: { way: GroundWay; near: number }[] = [];
  for (const element of elements) {
    if (element.type !== 'way') continue;
    const tags = element.tags ?? {};
    const kind = groundWayKind(tags);
    if (kind === null) continue;
    const points = (element.geometry ?? []).map((g) => toScene(g.lat, g.lon));
    if (points.length < 2) continue;
    const width = Number.parseFloat(tags['width'] ?? '');
    const surface = waySurface(tags);
    const push = (run: readonly Point[], near: number): void => {
      if (run.length < 2) return;
      kept.push({
        near,
        way: { kind, hard: isHardWay(kind, tags), ...(surface ? { surface } : {}), ...(tags['highway'] === 'service' ? { service: true as const } : {}), ...(width > 0.3 && width < 30 ? { widthM: width } : {}), d: packWay(thinLine(run, WAYS_TOLERANCE_M)) },
      });
    };
    if (kind === 'parking') {
      const near = Math.min(...points.map(([x, z]) => nearness(x, z)));
      if (near <= reach) push(points, near);
      continue;
    }
    let run: Point[] = [];
    let near = Infinity;
    for (const p of densified(points, 20)) {
      const d = nearness(p[0], p[1]);
      if (d <= reach) {
        run.push(p);
        near = Math.min(near, d);
        continue;
      }
      push(run, near);
      run = [];
      near = Infinity;
    }
    push(run, near);
  }
  let numbers = 0;
  return kept
    .sort((a, b) => a.near - b.near)
    .filter(({ way }) => {
      // One too long to fit leaves room for the ones after it.
      const fits = numbers + way.d.length <= WAYS_MAX_NUMBERS;
      if (fits) numbers += way.d.length;
      return fits;
    })
    .map(({ way }) => way);
};
