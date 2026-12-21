// #1181 — package a baked course into the files the client reads.
//
// A course up to 20 km is one file, `<courseId>.json`. A longer one keeps
// its scenery answer (buildings and land use, the bulk of a bundle) in 5 km
// chunks beside it, `<courseId>.c<index>.json`, which the client streams in
// as the row goes (Dan, 11 Dec: "Chunk by 5 km and stream"). Every file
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
 * needs, however far: bridges, the water, paths and roads, railways, rowing
 * clubs.
 */
const droppable = (element: OverpassElement): boolean => {
  const t = element.tags ?? {};
  if (t['bridge'] !== undefined || t['waterway'] !== undefined || t['highway'] !== undefined || t['railway'] !== undefined) return false;
  if (t['sport'] === 'rowing' || t['leisure'] === 'boathouse') return false;
  return t['building'] !== undefined || t['natural'] !== undefined || t['landuse'] !== undefined || t['leisure'] !== undefined;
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
  const candidates: Array<object> = [
    ...doc.scenery.filter(droppable).map((e) => ({ item: e as object, d: distance(e) })),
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

export interface PackedBundle {
  head: LandscapeBundleV1;
  chunks: LandscapeBundleChunk[];
  /** Buildings left out to fit the budget, over every file. */
  trimmed: number;
  /** The course's length along its line, metres. */
  lengthM: number;
}

export const packBundle = (
  baked: LandscapeBundleV1,
  route: readonly Coordinate[],
  options: { budget?: number; chunkedOverM?: number; chunkM?: number } = {},
): PackedBundle => {
  const budget = options.budget ?? LANDSCAPE_BUNDLE_BUDGET_GZ_BYTES;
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
