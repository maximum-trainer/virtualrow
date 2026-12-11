// #1203 — the map data of the bundled Charles River demo route.
//
// The demo is rendered by the same pipeline as a signed-in import of rownative
// course 142, but a guest never reaches Overpass or Open-Meteo for it. The raw
// answers those services gave are baked once on a GitHub runner
// (.github/workflows/osm-fixtures.yml → scripts/bake-demo-route-enrichment.ts)
// and served from public/assets/rownative/ on the app's own origin. Each loader
// resolves null when its file is missing or malformed; callers then fall back
// without going to the network.

import { assetUrl } from '../utils/assetUrl';
import type { Coordinate } from '../types/index';
import type { OverpassElement } from './routeEnrichmentService';
import type { LandscapeRecord } from './landscapeCache';

export interface DemoRouteEnrichmentInputs {
  readonly water: OverpassElement[];
  readonly scenery: OverpassElement[];
  readonly elevation: Array<number | null>;
  readonly bakedAt: string;
}

export const DEMO_BUNDLE_FILES = {
  water: 'assets/rownative/charles-demo-osm-water.json',
  scenery: 'assets/rownative/charles-demo-osm-scenery.json',
  elevation: 'assets/rownative/charles-demo-elevation.json',
  landscape: 'assets/rownative/charles-demo-landscape.json',
} as const;

const fetchJson = async <T>(path: string): Promise<T | null> => {
  if (typeof fetch !== 'function') return null;
  try {
    const response = await fetch(assetUrl(path));
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
};

/**
 * A short fingerprint of a line (FNV-1a over 6-decimal coordinates). The bake
 * stamps it on every file, and a bundle baked for another line is ignored, so
 * a geometry change without a re-bake falls back instead of dressing the
 * wrong river.
 */
export const demoCoordinatesKey = (coordinates: readonly Coordinate[]): string => {
  let hash = 0x811c9dc5;
  const text = coordinates.map((c) => `${c.lat.toFixed(6)},${c.lng.toFixed(6)}`).join(';');
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${coordinates.length}:${hash.toString(16).padStart(8, '0')}`;
};

let enrichmentInputs: Promise<DemoRouteEnrichmentInputs | null> | null = null;
let enrichmentKey: string | null = null;
let landscapeRecord: Promise<LandscapeRecord | null> | null = null;

interface BakeMeta {
  coordinatesKey?: string;
  bakedAt?: string;
}

/**
 * The Overpass water and scenery answers and the elevations for `coordinates`,
 * fetched once per page; null when a file is missing or was baked for another line.
 */
export const loadDemoRouteEnrichmentInputs = (
  coordinates: readonly Coordinate[],
): Promise<DemoRouteEnrichmentInputs | null> => {
  const key = demoCoordinatesKey(coordinates);
  if (enrichmentKey !== key) enrichmentInputs = null;
  enrichmentKey = key;
  enrichmentInputs ??= (async () => {
    const [water, scenery, elevation] = await Promise.all([
      fetchJson<BakeMeta & { elements?: OverpassElement[] }>(DEMO_BUNDLE_FILES.water),
      fetchJson<BakeMeta & { elements?: OverpassElement[] }>(DEMO_BUNDLE_FILES.scenery),
      fetchJson<BakeMeta & { elevation?: Array<number | null> }>(DEMO_BUNDLE_FILES.elevation),
    ]);
    if (!water?.elements || !scenery?.elements || !elevation?.elevation) return null;
    if ([water, scenery, elevation].some((file) => file.coordinatesKey !== key)) return null;
    if (elevation.elevation.length !== coordinates.length) return null;
    return {
      water: water.elements,
      scenery: scenery.elements,
      elevation: elevation.elevation,
      bakedAt: water.bakedAt ?? 'unknown',
    };
  })();
  return enrichmentInputs;
};

export interface SerializedLandscapeRecord extends Omit<LandscapeRecord, 'elevation'> {
  elevation?: {
    spacingM: number;
    lat0Index: number;
    lng0Index: number;
    heights: Array<number | null>;
    water: Array<number | null>;
  };
}

const toFloats = (values: Array<number | null>): Float32Array =>
  Float32Array.from(values, (v) => (typeof v === 'number' ? v : Number.NaN));

/** JSON has no NaN or typed arrays: an unfetched height is written as null. */
export const serializeLandscapeRecord = (record: LandscapeRecord): SerializedLandscapeRecord => {
  const { elevation, ...rest } = record;
  const nulls = (a: Float32Array) => Array.from(a, (v) => (Number.isFinite(v) ? v : null));
  return {
    ...rest,
    ...(elevation
      ? { elevation: { ...elevation, heights: nulls(elevation.heights), water: nulls(elevation.water) } }
      : {}),
  };
};

export const deserializeLandscapeRecord = (raw: SerializedLandscapeRecord): LandscapeRecord => {
  const { elevation, ...rest } = raw;
  return {
    ...rest,
    ...(elevation
      ? { elevation: { ...elevation, heights: toFloats(elevation.heights), water: toFloats(elevation.water) } }
      : {}),
  };
};

/** The landscape record (terrain grid, land cover, built form), fetched once per page. */
export const loadDemoLandscapeRecord = (): Promise<LandscapeRecord | null> => {
  landscapeRecord ??= fetchJson<SerializedLandscapeRecord>(DEMO_BUNDLE_FILES.landscape).then((raw) =>
    raw && typeof raw.key === 'string' ? deserializeLandscapeRecord(raw) : null,
  );
  return landscapeRecord;
};

/** Forget what was fetched. For tests. */
export const resetDemoRouteBundleCache = (): void => {
  enrichmentInputs = null;
  enrichmentKey = null;
  landscapeRecord = null;
};
