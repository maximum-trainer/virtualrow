// #1181 — package a baked course into the files the client reads.
//
// A course up to 20 km is one file, `<courseId>.json`. A longer one keeps
// its scenery answer (buildings and land use, the bulk of a bundle) in 5 km
// chunks beside it, `<courseId>.c<index>.json`, which the client streams in
// as the row goes (Dan, 11 Dec: "Chunk by 5 km and stream"). Every file
// stays inside the 400 kB gzipped budget (test case 6): over it, the
// buildings farthest from the route go first.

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
import type { Coordinate } from '../src/lib/types/index';

export const serializeBundleFile = (doc: unknown): string => `${JSON.stringify(doc)}\n`;
export const gzBytes = (text: string): number => gzipSync(text, { level: 9 }).length;

const metres = (a: Coordinate, b: Coordinate) =>
  Math.hypot((a.lat - b.lat) * 110_574, (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180));

const elementCentre = (element: OverpassElement): Coordinate | null => {
  const points = element.geometry ?? element.members?.flatMap((m) => m.geometry ?? []) ?? [];
  if (points.length === 0) return null;
  const sum = points.reduce((acc, p) => ({ lat: acc.lat + p.lat, lng: acc.lng + p.lon }), { lat: 0, lng: 0 });
  return { lat: sum.lat / points.length, lng: sum.lng / points.length };
};

/**
 * Test case 6 — a file over the budget loses the buildings farthest from the
 * route first, the way the enrichment cache already trims (#1040 FR7).
 */
export const withinBudget = <T extends { readonly scenery: OverpassElement[] }>(
  doc: T,
  route: readonly Coordinate[],
  budget: number = LANDSCAPE_BUNDLE_BUDGET_GZ_BYTES,
): { doc: T; trimmed: number } => {
  let text = serializeBundleFile(doc);
  if (gzBytes(text) <= budget) return { doc, trimmed: 0 };
  const thinned = route.filter((_, i) => i % 4 === 0);
  const distance = (element: OverpassElement) => {
    const centre = elementCentre(element);
    return centre ? Math.min(...thinned.map((p) => metres(centre, p))) : 0;
  };
  const buildings = doc.scenery
    .filter((e) => e.tags?.['building'] !== undefined)
    .map((e) => ({ e, d: distance(e) }))
    .sort((a, b) => b.d - a.d)
    .map(({ e }) => e);
  const dropped = new Set<OverpassElement>();
  let current = doc;
  while (gzBytes(text) > budget && dropped.size < buildings.length) {
    const step = Math.max(1, Math.ceil((buildings.length - dropped.size) / 10));
    for (const e of buildings.slice(dropped.size, dropped.size + step)) dropped.add(e);
    current = { ...doc, scenery: doc.scenery.filter((e) => !dropped.has(e)), trimmed: { buildings: dropped.size } };
    text = serializeBundleFile(current);
  }
  return { doc: current, trimmed: dropped.size };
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
  const head: LandscapeBundleV1 = {
    ...baked,
    scenery: [],
    chunks: chunks.map(({ index, fromM, toM }) => ({ index, fromM, toM })),
  };
  return { head, chunks, trimmed, lengthM };
};
