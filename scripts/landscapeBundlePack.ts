// #1181 — package a baked course into the files the client reads.
//
// A course up to 20 km is one file, `<courseId>.json`. A longer one keeps
// its scenery answer (buildings and land use, the bulk of a bundle) in 5 km
// chunks beside it, `<courseId>.c<index>.json`, which the client streams in
// as the row goes (maintainer, 11 Dec: "Chunk by 5 km and stream"). Every file
// stays inside the 400 kB gzipped budget (test case 6): over it, what is
// farthest from the route goes first, buildings and land alike.

import { gzipSync } from 'node:zlib';
import {
  LANDSCAPE_BUNDLE_BUDGET_GZ_BYTES,
  LANDSCAPE_BUNDLE_CHUNKED_OVER_M,
  LANDSCAPE_BUNDLE_CHUNK_M,
  chunkScenery,
  distancesAlong,
  type LandscapeBundleChunk,
  type LandscapeBundleV1,
} from '../src/lib/adapters/landscapeBundle';
import type { OverpassElement } from '../src/lib/adapters/routeEnrichmentService';
import type { SerializedLandscapeRecord } from '../src/lib/adapters/demoRouteBundle';
import { latLngToMeters } from '../src/lib/utils/geoUtils';
import type { Coordinate } from '../src/lib/types/index';

export const serializeBundleFile = (doc: unknown): string => `${JSON.stringify(doc)}\n`;
// The default zlib level, as the contract test measures it: a level-9
// reading is ~4% smaller and let a 405 kB file through as 396 kB (#1181).
export const gzBytes = (text: string): number => gzipSync(text).length;

const metres = (a: Coordinate, b: Coordinate) =>
  Math.hypot((a.lat - b.lat) * 110_574, (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180));

const elementCentre = (element: OverpassElement): Coordinate | null => {
  // A node is where it is: without this every tree node measured 0 m from the route.
  if (typeof element.lat === 'number' && typeof element.lon === 'number') return { lat: element.lat, lng: element.lon };
  const points = element.geometry ?? element.members?.flatMap((m) => m.geometry ?? []) ?? [];
  if (points.length === 0) return null;
  const sum = points.reduce((acc, p) => ({ lat: acc.lat + p.lat, lng: acc.lng + p.lon }), { lat: 0, lng: 0 });
  return { lat: sum.lat / points.length, lng: sum.lng / points.length };
};

/**
 * What the budget may leave out, farthest first: buildings, and the land
 * around them (natural, land use, leisure). Never what the course itself
 * needs, however far: bridges, the water, paths, railways, rowing clubs, and
 * the streets that lead onto a bridge (`joinsBridge`: its ramps follow them).
 * Other streets and car parks are ground round the houses (`mapped-ways`).
 */
const droppable = (element: OverpassElement, joinsBridge: (element: OverpassElement) => boolean): boolean => {
  const t = element.tags ?? {};
  if (t['bridge'] === undefined && (t['amenity'] === 'parking' || STREETS.has(t['highway'] ?? ''))) return !joinsBridge(element);
  if (t['bridge'] !== undefined || t['waterway'] !== undefined || t['highway'] !== undefined || t['railway'] !== undefined) return false;
  if (t['sport'] === 'rowing' || t['leisure'] === 'boathouse') return false;
  return t['building'] !== undefined || t['natural'] !== undefined || t['landuse'] !== undefined || t['leisure'] !== undefined;
};

const STREETS: ReadonlySet<string> = new Set(['residential', 'service', 'living_street', 'unclassified', 'track', 'tertiary', 'secondary', 'primary']);

/** Whether a way shares a point with a bridge's deck. */
const bridgeJoiner = (scenery: readonly OverpassElement[]): ((element: OverpassElement) => boolean) => {
  const key = (p: { readonly lat: number; readonly lon: number }): string => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
  const decks = new Set(scenery.filter((e) => e.tags?.['bridge'] !== undefined).flatMap((e) => (e.geometry ?? []).map(key)));
  return (element) => (element.geometry ?? []).some((p) => decks.has(key(p)));
};

type Footprint = NonNullable<SerializedLandscapeRecord['built']>['footprints'][number];
type Fittable = { readonly scenery: OverpassElement[]; readonly landscape?: SerializedLandscapeRecord | null };

/**
 * Test case 6 — a file over the budget loses the buildings farthest from the
 * route first, the way the enrichment cache already trims (#1040 FR7). Both
 * kinds count: the scenery answer's buildings and, since #1233 lets a city's
 * built-form query finish, the landscape record's footprints. The record's
 * scene XZ is metres from the route's first point (`routeFrame`).
 */
/** Buildings (scenery ones and footprints) and the rest of what was left out. */
const trimCounts = (dropped: ReadonlySet<object>): { buildings: number; scenery: number } => {
  let buildings = 0;
  for (const item of dropped) if (!('tags' in item) || (item as OverpassElement).tags?.['building'] !== undefined) buildings += 1;
  return { buildings, scenery: dropped.size - buildings };
};

export const withinBudget = <T extends Fittable>(
  doc: T,
  route: readonly Coordinate[],
  budget: number = LANDSCAPE_BUNDLE_BUDGET_GZ_BYTES,
): { doc: T; trimmed: number } => {
  let text = serializeBundleFile(doc);
  if (gzBytes(text) <= budget) return { doc, trimmed: 0 };
  const thinned = route.filter((_, i) => i % 4 === 0);
  const origin = route[0];
  const sceneRoute = origin
    ? thinned.map((p) => {
        const m = latLngToMeters(p.lat, p.lng, origin.lat, origin.lng);
        return [m.x, -m.y] as const;
      })
    : [];
  const distance = (element: OverpassElement) => {
    const centre = elementCentre(element);
    return centre ? Math.min(...thinned.map((p) => metres(centre, p))) : 0;
  };
  const footprintDistance = (f: Footprint) => {
    if (f.points.length === 0 || sceneRoute.length === 0) return 0;
    const x = f.points.reduce((sum, p) => sum + p[0], 0) / f.points.length;
    const z = f.points.reduce((sum, p) => sum + p[1], 0) / f.points.length;
    return Math.min(...sceneRoute.map(([px, pz]) => Math.hypot(x - px, z - pz)));
  };
  const built = doc.landscape?.built;
  const joinsBridge = bridgeJoiner(doc.scenery);
  const candidates: Array<object> = [
    ...doc.scenery.filter((e) => droppable(e, joinsBridge)).map((e) => ({ item: e as object, d: distance(e) })),
    ...(built?.footprints ?? []).map((f) => ({ item: f as object, d: footprintDistance(f) })),
  ]
    .sort((a, b) => b.d - a.d)
    .map(({ item }) => item);
  const dropped = new Set<object>();
  let current = doc;
  while (gzBytes(text) > budget && dropped.size < candidates.length) {
    const step = Math.max(1, Math.ceil((candidates.length - dropped.size) / 10));
    for (const item of candidates.slice(dropped.size, dropped.size + step)) dropped.add(item);
    current = {
      ...doc,
      scenery: doc.scenery.filter((e) => !dropped.has(e)),
      ...(doc.landscape && built
        ? { landscape: { ...doc.landscape, built: { ...built, footprints: built.footprints.filter((f) => !dropped.has(f)) } } }
        : {}),
      trimmed: trimCounts(dropped),
    };
    text = serializeBundleFile(current);
  }
  return { doc: current, trimmed: trimCounts(dropped).buildings };
};

/** Water within this of the course is packed exactly: water detection reads it. */
export const FAR_WATER_NEAR_M = 1_000;
/** Farther out a coast is an outline to this tolerance, metres. */
export const FAR_WATER_TOLERANCE_M = 40;

type GeoPoint = { lat: number; lon: number };

/**
 * Course 179's water answer was 366 kB gzipped of its 400 kB budget, nearly
 * all one natural=bay relation (the Firth of Clyde, 33,399 points) reaching
 * kilometres from the course. Every point within {@link FAR_WATER_NEAR_M}
 * of the line stays; a run of points beyond it is simplified
 * (Douglas-Peucker) between the near points either side, and every way
 * keeps both ends, so a relation's rings still join.
 */
export const slimFarWater = (water: readonly OverpassElement[], route: readonly Coordinate[]): OverpassElement[] => {
  if (route.length === 0) return [...water];
  const lat0 = route[0]!.lat;
  const kx = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  const ky = 110_574;
  const line = route.filter((_, i) => i % 2 === 0 || i === route.length - 1).map((c) => [c.lng * kx, c.lat * ky] as const);
  const xs = line.map(([x]) => x);
  const ys = line.map(([, y]) => y);
  const box = { minX: Math.min(...xs) - FAR_WATER_NEAR_M, maxX: Math.max(...xs) + FAR_WATER_NEAR_M, minY: Math.min(...ys) - FAR_WATER_NEAR_M, maxY: Math.max(...ys) + FAR_WATER_NEAR_M };
  const near = (p: GeoPoint): boolean => {
    const x = p.lon * kx;
    const y = p.lat * ky;
    if (x < box.minX || x > box.maxX || y < box.minY || y > box.maxY) return false;
    for (let i = 0; i < Math.max(1, line.length - 1); i += 1) {
      const [ax, ay] = line[i]!;
      const [bx, by] = line[Math.min(i + 1, line.length - 1)]!;
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
      if (Math.hypot(x - ax - t * dx, y - ay - t * dy) <= FAR_WATER_NEAR_M) return true;
    }
    return false;
  };
  const offLine = (p: GeoPoint, a: GeoPoint, b: GeoPoint): number => {
    const [px, py, ax, ay, bx, by] = [p.lon * kx, p.lat * ky, a.lon * kx, a.lat * ky, b.lon * kx, b.lat * ky];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
    return Math.hypot(px - ax - t * dx, py - ay - t * dy);
  };
  const simplify = (points: readonly GeoPoint[], keep: boolean[], from: number, to: number) => {
    const stack: Array<[number, number]> = [[from, to]];
    while (stack.length > 0) {
      const [a, b] = stack.pop()!;
      let worst = -1;
      let at = -1;
      for (let i = a + 1; i < b; i += 1) {
        const d = offLine(points[i]!, points[a]!, points[b]!);
        if (d > worst) {
          worst = d;
          at = i;
        }
      }
      if (at >= 0 && worst > FAR_WATER_TOLERANCE_M) {
        keep[at] = true;
        stack.push([a, at], [at, b]);
      }
    }
  };
  const slim = (points: GeoPoint[] | undefined): GeoPoint[] | undefined => {
    if (!points || points.length < 3) return points;
    const isNear = points.map(near);
    if (isNear.every(Boolean)) return points;
    const keep = isNear.slice();
    keep[0] = true;
    keep[points.length - 1] = true;
    let i = 0;
    while (i < points.length) {
      if (isNear[i]) {
        i += 1;
        continue;
      }
      let j = i;
      while (j + 1 < points.length && !isNear[j + 1]) j += 1;
      simplify(points, keep, Math.max(0, i - 1), Math.min(points.length - 1, j + 1));
      i = j + 1;
    }
    return points.filter((_, k) => keep[k]);
  };
  return water.map((element) => {
    if (element.geometry) {
      const geometry = slim(element.geometry);
      return geometry === element.geometry ? element : { ...element, geometry: geometry ?? [] };
    }
    if (element.members) {
      let changed = false;
      const members = element.members.map((m) => {
        const geometry = slim(m.geometry);
        if (geometry === m.geometry) return m;
        changed = true;
        return { ...m, geometry: geometry ?? [] };
      });
      return changed ? { ...element, members } : element;
    }
    return element;
  });
};

export interface PackedBundle {
  head: LandscapeBundleV1;
  chunks: LandscapeBundleChunk[];
  /** Buildings left out to fit the budget, over every file. */
  trimmed: number;
  /** The course's length along its line, metres. */
  lengthM: number;
}

export const packBundle = (
  bakedIn: LandscapeBundleV1,
  route: readonly Coordinate[],
  options: { budget?: number; chunkedOverM?: number; chunkM?: number } = {},
): PackedBundle => {
  const budget = options.budget ?? LANDSCAPE_BUNDLE_BUDGET_GZ_BYTES;
  const baked: LandscapeBundleV1 = { ...bakedIn, water: slimFarWater(bakedIn.water, route) };
  const along = distancesAlong(route);
  const lengthM = along[along.length - 1] ?? 0;
  if (lengthM <= (options.chunkedOverM ?? LANDSCAPE_BUNDLE_CHUNKED_OVER_M)) {
    const { doc, trimmed } = withinBudget(baked, route, budget);
    return { head: doc, chunks: [], trimmed, lengthM };
  }
  let trimmed = 0;
  const chunks = chunkScenery(baked.scenery, route, options.chunkM ?? LANDSCAPE_BUNDLE_CHUNK_M).map((part) => {
    const chunk: LandscapeBundleChunk = {
      schemaVersion: baked.schemaVersion,
      courseId: baked.courseId,
      coordinatesKey: baked.coordinatesKey,
      index: part.index,
      fromM: Math.round(part.fromM),
      toM: Math.round(part.toM),
      scenery: part.scenery,
    };
    const fitted = withinBudget(chunk, route, budget);
    trimmed += fitted.trimmed;
    return fitted.doc;
  });
  const fittedHead = withinBudget<LandscapeBundleV1>(
    { ...baked, scenery: [], chunks: chunks.map(({ index, fromM, toM }) => ({ index, fromM, toM })) },
    route,
    budget,
  );
  return { head: fittedHead.doc, chunks, trimmed: trimmed + fittedHead.trimmed, lengthM };
};
