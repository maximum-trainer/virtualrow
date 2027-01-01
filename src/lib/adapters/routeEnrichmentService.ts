import { MIN_NAVIGABLE_WIDTH_METERS } from '../scene/navigableWidth';
import type { Coordinate, WaterRoute } from '../types/index';
import {
  calculateBearing,
  distanceBetweenLatLng,
  normalizeBearingDelta,
  routeTotalDistanceMeters,
} from '../utils/geoUtils';

/** Open-Meteo answers up to 100 coordinates per elevation request. */
export const ELEVATION_BATCH_LIMIT = 100;
export const ROUTE_SEGMENT_LENGTH_METERS = 50;
export const ROUTE_ENRICHMENT_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** #741 FR5 — which Overpass query an enrichment is waiting on. */
export type EnrichmentPhase = 'water' | 'scenery';

/**
 * #741 FR2 / D1 — Open-Meteo's elevation API (Copernicus DEM, 90 m). It sends
 * CORS headers, so it works from the browser; the public OpenTopoData API
 * did not, and failed on every route.
 */
export const ELEVATION_API_URL = 'https://api.open-meteo.com/v1/elevation';
import { findCrossings, type Crossing } from '../utils/bridgeCrossings';
import { loadDemoRouteEnrichmentInputs } from './demoRouteBundle';
import { DEMO_ROUTE_ID } from '../../data/demoRouteCoordinates';
import { coordinatesKey, type LandscapeBundleV1 } from './landscapeBundle';
import { landscapeBundleLoader, type LandscapeBundleSource } from './landscapeBundleLoader';
import { mapOsmTagsToSceneryProfile } from '../utils/sceneryFromTags';
import { SHORE_RAY_LIMIT_METERS, type DetectedSample } from '../utils/shoreDetection';
import type { RouteWaterClass } from '../utils/waterClassification';
import { createWorkerDetectionRunner, type RouteDetectionRunner } from './routeDetectionRunner';
import {
  ISLAND_RELATION_MAX_MEMBERS,
  OverpassWaterCache,
  buildWaterQueryForBox,
  overpassWaterCache,
} from './overpassWaterCache';

export { ISLAND_RELATION_MAX_MEMBERS };
import { LAKE_POLYGON_STORE_VERTICES, lakePolygonsForTier, type LakePolygon } from '../utils/lakePolygons';
import { SCENE_SCALE } from '../utils/worldScale';
import { createRouteDistanceIndex } from '../domain/routeDistanceIndex';
import { resolveWaterType } from '../scenery/waterType';

// #1327 FR4 — the endpoints live in one shared list; re-exported for the
// scripts and tests that import them from here.
import { OVERPASS_API_URL, OVERPASS_MIRROR_URL, createOverpassRotation, type OverpassRotation } from './overpassEndpoints';
export { OVERPASS_API_URL, OVERPASS_MIRROR_URL };
/** #741 FR4 — client-side limits per query; the server's own `[timeout:]` is a little under each. */
export const OVERPASS_WATER_TIMEOUT_MS = 20_000;
export const OVERPASS_SCENERY_TIMEOUT_MS = 40_000;
const ROUTE_ENRICHMENT_CACHE_ROOT = 'virtualrow:route-enrichment:';
/**
 * v2: the water type comes from OSM detection (#493). v3: each segment also
 * carries the measured shore on each side (FR16) and each bank's land (FR18).
 * v4: a lake route carries its lake's outline (Phase 3) and each segment says
 * whether it is on it. v5: a segment with a sample on land is no longer on the
 * lake, and the lake keeps those samples (Phase 4, FR8). v6: bridge approaches
 * (#1323). v7: buildings keep OSM roof shape, colour and material, and
 * crossings their span (#1194). v8: a lake route's outlines are every water
 * area it rows on, not only the lake ones (a bay or cut between two lakes was
 * drawn as land). v9: a crossing's progress is its share of the route's
 * length, not of its points, and a bridge's sidewalks merge into it. v10: the
 * bank's edge and land (`waterfronts`) and the ways beside the water.
 * Entries under the bare root or an older version are pruned on start-up (D9 b).
 */
const ROUTE_ENRICHMENT_CACHE_PREFIX = `${ROUTE_ENRICHMENT_CACHE_ROOT}v10:`;

export type { SceneryProfile } from '../types/index';
import type { SceneryProfile } from '../types/index';
import { shoreBiomesAlong, type ShoreBiomeStrip } from '../utils/shoreBiomes';
import { waterfrontsAlong, type WaterfrontStrip } from '../utils/waterfronts';
import { groundWaysAlong, packWays, unpackWays, type GroundWay } from '../utils/groundWays';
import { hasTowpath, towpathsAlong, type TowpathStrip } from '../utils/towpaths';
import { rowingClubsAlong, type RowingClub } from '../utils/rowingClubs';
import { readOverpassElements } from './overpassReply';
import {
  profileAt,
  seededBiomeScheduleFor,
  type BiomeReach,
} from './seededBiomeSchedule';

export type WaterBodyType =
  | 'river'
  | 'canal'
  | 'stream'
  | 'lake'
  | 'reservoir'
  /** Sea, bays, straits, and lakes too wide to see across (#493 D12 c, D13). */
  | 'open_water'
  | 'unknown';

export interface RouteSegmentEnrichment {
  index: number;
  startMeters: number;
  endMeters: number;
  sceneryProfile: SceneryProfile;
  treeDensity: number;
  vegetationDensity: number;
  buildingDensity: number;
  objectScale: number;
  waterWidthMeters: number;
  dragMultiplier: number;
  bearing: number;
  bearingDelta: number;
  /**
   * Metres from the route to the mapped shore (or an island) on each side,
   * from OSM detection (#493 FR16). `null` is open water: no shore within
   * `SHORE_RAY_LIMIT_METERS`. Absent where nothing was measured, which keeps
   * the water centred on the route at `waterWidthMeters`.
   */
  leftShoreMeters?: number | null | undefined;
  rightShoreMeters?: number | null | undefined;
  /**
   * The land beyond each bank's shore (#493 FR18), where detection found a
   * mapped area there. Absent on a side with none, which then shows
   * `sceneryProfile` like both banks used to.
   */
  leftSceneryProfile?: SceneryProfile | undefined;
  rightSceneryProfile?: SceneryProfile | undefined;
  /**
   * The segment is on the lake whose outline `RouteEnrichmentData.lakes`
   * carries (#493 Phase 3, D5 a): the lake is drawn there instead of the
   * ribbon. Absent everywhere else.
   */
  onLake?: true | undefined;
}

export interface RouteEnrichmentData {
  routeId: string;
  elevations: number[];
  segmentProfiles: RouteSegmentEnrichment[];
  waterBodyType: WaterBodyType;
  /** Bridges over the route, in route order (#232). Absent on cached data written before it existed. */
  crossings?: Crossing[] | undefined;
  waterWidthMeters: number;
  waterColor: string;
  waveIntensity: number;
  /**
   * What OSM detection found along the route (#493 FR22): each water type's share
   * of the on-water samples, and the sample counts. Absent on fallback data.
   */
  waterDetection?: WaterDetectionSummary | undefined;
  /**
   * #1297 — the water is real but the buildings and land-use query failed,
   * so the banks are bare. Never cached; the row screen offers Retry.
   */
  sceneryUnavailable?: true | undefined;
  /**
   * The lake a lake or reservoir route is on, drawn by its real outline
   * (#493 Phase 3, D2 a): the rings around the route with their islands, and
   * the one height its flat surface sits at (D11 a). Absent on every other
   * route, and on a lake route OSM has no outline for.
   */
  lakes?: LakeSurface | undefined;
  /**
   * OSM buildings near the route (#549 slice 4). Absent on fallback data,
   * on cached entries written before this field, and when Overpass returned
   * no building ways near the route. Each entry's `footprint` is the raw
   * lat/lng polygon from `way["building"]` or the outer ring of a
   * `relation["building"]`; the shell/engine convert to scene metres and
   * build axis-aligned prisms through the `BuildingsPass`.
   */
  buildings?: OsmBuilding[] | undefined;
  /**
   * #725 FR10 — the shoreline biome on each bank every 25 m (grass, reed,
   * gravel, sand, rock; `utils/shoreBiomes.ts`), from the OSM land beside the
   * measured shore. Absent on fallback data and on entries cached before it
   * existed, which draw grass.
   */
  shoreBiomes?: ShoreBiomeStrip | undefined;
  /**
   * `waterfront` — what each bank's edge is built of and where its riverside
   * path runs, every 25 m (`utils/waterfronts.ts`).
   */
  waterfronts?: WaterfrontStrip | undefined;
  /** `mapped-ways` — the paths, streets and car parks beside the water (`utils/groundWays.ts`). */
  groundWays?: readonly GroundWay[] | undefined;
  /**
   * #1146 FR3 — the OSM footway, path or cycleway on each bank every 25 m
   * (`utils/towpaths.ts`), where the bank-side figures walk and ride.
   * Absent when neither bank has one, on fallback data and on entries cached
   * before it existed: no figures then.
   */
  towpaths?: TowpathStrip | undefined;
  /**
   * #1146 FR6 / FR7 — the named rowing clubs (OSM `sport=rowing`) within
   * 300 m of the route, in route order. Absent when there are none.
   */
  rowingClubs?: RowingClub[] | undefined;
  /**
   * Where `elevations` came from. `'unavailable'` means the elevation lookup
   * failed and the profile is flat zeros while everything else (water shape,
   * shore widths, land use, buildings, crossings) is real OSM data. Absent on
   * entries cached before this field and on the synthetic fallback.
   */
  elevationSource?: 'network' | 'unavailable' | undefined;
  /**
   * #741 FR1 — what the scene is built from: real OSM data with elevations,
   * real OSM data on flat terrain, or the synthetic fallback. Read it with
   * `enrichmentSourceOf`, which also covers entries cached before this field.
   */
  enrichmentSource?: EnrichmentSource | undefined;
  fetchedAt: number;
  /**
   * #1181 — a course over 20 km whose bundle is baked in 5 km chunks: how
   * many chunks of scenery were still on their way when this was built.
   * The caller asks again once they are in; such a result is not cached.
   */
  bundleChunksPending?: number | undefined;
  /** `'bundle'`: water and scenery came from the course's pre-baked landscape bundle (#1181). */
  source: 'network' | 'cache' | 'fallback' | 'bundle';
}

/**
 * `'bundle'` (#1181) is real OSM data with real elevations, read from the
 * course's pre-baked bundle rather than asked of Overpass live.
 */
export type EnrichmentSource = 'osm' | 'osm-no-elevation' | 'fallback' | 'bundle';

/** #741 FR1 — which of the three an enrichment is, whether or not it carries the field. */
export const enrichmentSourceOf = (data: RouteEnrichmentData): EnrichmentSource => {
  if (data.enrichmentSource) return data.enrichmentSource;
  if (data.source === 'fallback') return 'fallback';
  return data.elevationSource === 'unavailable' ? 'osm-no-elevation' : 'osm';
};

/** OSM building footprint pulled from Overpass. */
export interface OsmBuilding {
  /** Lat/lng polygon vertices in Overpass order (closed if the source closed). */
  footprint: Coordinate[];
  /** Height in metres from `height` or `building:levels` × 3 m; absent → caller's default. */
  heightMeters?: number | undefined;
  /** The raw `building` tag value — handy for optional palette picking. */
  kind?: string;
  /** #1194 FR3 — `roof:shape`, `building:colour`, `building:material` when tagged. */
  roofShape?: string | undefined;
  colour?: string | undefined;
  material?: string | undefined;
}

export interface LakeSurface {
  polygons: LakePolygon[];
  /** The median route elevation over the lake segments, in metres. */
  elevationMeters: number;
  /** Route samples on land where the route is otherwise on the lake (FR8); absent when none. */
  offWater?: Coordinate[];
}

export interface WaterDetectionSummary {
  shares: RouteWaterClass['shares'];
  water: number;
  land: number;
  unknown: number;
}

interface CachedRouteEnrichment {
  savedAt: number;
  data: RouteEnrichmentData;
  /**
   * #1297 — set on records written since #1233, whose Overpass answers were
   * checked for a timeout remark. An unstamped record may hold a timeout read
   * as an empty answer, so it is refreshed (or, when empty, ignored).
   */
  overpassCheck?: number;
  /** `data.groundWays`, packed: as objects they took room the buildings needed. */
  ways?: string;
}

/** #1297 — the stamp on records whose Overpass answers were checked (#1233). */
export const ROUTE_ENRICHMENT_OVERPASS_CHECK = 1;

/**
 * #1297 — what an Overpass timeout read as an empty answer leaves behind: a
 * live OSM result with no water under the route, no buildings and no crossings.
 */
const looksLikeEmptyOverpassAnswer = (data: RouteEnrichmentData): boolean =>
  data.source !== 'fallback'
  && (data.waterDetection?.water ?? 0) === 0
  && !(data.buildings?.length)
  && !(data.crossings?.length);

interface BoundingBox {
  minLat: number;
  minLng: number;
  maxLat: number;
  maxLng: number;
}

interface OverpassGeometryPoint {
  lat: number;
  lon: number;
}

export interface OverpassElement {
  type: string;
  id?: number;
  lat?: number;
  lon?: number;
  bounds?: {
    minlat: number;
    minlon: number;
    maxlat: number;
    maxlon: number;
  };
  geometry?: OverpassGeometryPoint[] | undefined;
  /** A way's node ids, parallel to `geometry` under `out geom` (#1323: bridge approaches). */
  nodes?: number[];
  tags?: Record<string, string>;
  /** Relation members, each with its own geometry under `out geom` (#493). */
  members?: Array<{
    type: string;
    ref: number;
    role: string;
    geometry?: OverpassGeometryPoint[];
  }>;
}

interface ElevationResponse {
  elevation?: Array<number | null>;
}

interface CacheLookupResult {
  data: RouteEnrichmentData | null;
  stale: boolean;
}

export const SCENERY_PROFILE_CONFIG: Record<
  SceneryProfile,
  Pick<
    RouteSegmentEnrichment,
    'treeDensity' | 'vegetationDensity' | 'buildingDensity' | 'objectScale'
  >
> = {
  forest: {
    treeDensity: 1,
    vegetationDensity: 0.85,
    buildingDensity: 0.05,
    objectScale: 1.15,
  },
  residential: {
    treeDensity: 0.55,
    vegetationDensity: 0.55,
    buildingDensity: 0.4,
    objectScale: 1,
  },
  commercial: {
    treeDensity: 0.15,
    vegetationDensity: 0.2,
    buildingDensity: 0.8,
    objectScale: 1.05,
  },
  farmland: {
    treeDensity: 0.22,
    vegetationDensity: 0.45,
    buildingDensity: 0.08,
    objectScale: 0.9,
  },
  beach: {
    treeDensity: 0.18,
    vegetationDensity: 0.35,
    buildingDensity: 0.04,
    objectScale: 0.95,
  },
  wetland: {
    treeDensity: 0.3,
    vegetationDensity: 0.8,
    buildingDensity: 0.03,
    objectScale: 0.92,
  },
  fallback: {
    treeDensity: 0.45,
    vegetationDensity: 0.5,
    buildingDensity: 0.1,
    objectScale: 1,
  },
  // #712 FR1 phase 1 numbers. Each row is the four per-segment scalars; the
  // sibling `SCENERY_PROFILES` in `sceneryConfig.ts` carries the renderer-side
  // species / ground-cover / height-range config for the same profile.
  scrub: { treeDensity: 0.08, vegetationDensity: 0.4, buildingDensity: 0, objectScale: 0.85 },
  woodland: { treeDensity: 0.75, vegetationDensity: 0.75, buildingDensity: 0.02, objectScale: 1 },
  'forest-medium': { treeDensity: 1, vegetationDensity: 0.85, buildingDensity: 0.05, objectScale: 1.15 },
  'forest-high': { treeDensity: 1, vegetationDensity: 0.9, buildingDensity: 0.03, objectScale: 1.2 },
  village: { treeDensity: 0.5, vegetationDensity: 0.5, buildingDensity: 0.35, objectScale: 1 },
  town: { treeDensity: 0.3, vegetationDensity: 0.35, buildingDensity: 0.7, objectScale: 1.05 },
  'small-city': { treeDensity: 0.15, vegetationDensity: 0.2, buildingDensity: 0.9, objectScale: 1.1 },
  parkland: { treeDensity: 0.4, vegetationDensity: 0.6, buildingDensity: 0.02, objectScale: 0.95 },
  orchard: { treeDensity: 0.6, vegetationDensity: 0.3, buildingDensity: 0.03, objectScale: 0.9 },
};

const defaultStorage = () => {
  if (typeof window === 'undefined') return null;
  return window.localStorage;
};

/**
 * Diagnostic logging for the enrichment pipeline.
 *
 * Gated on `DEV` *and* a non-test mode: Vitest runs with `DEV === true`, so a
 * bare `DEV` check turned every unit-test run into a wall of `stdout` blocks
 * that masked real diagnostics. Dev-browser behaviour is unchanged.
 */
const debugLog = (message: string) => {
  const env = import.meta.env;
  if (env?.DEV && env.MODE !== 'test') {
    console.debug(message);
  }
};

/**
 * Constrain an upstream elevation payload to exactly one finite number per
 * route coordinate.
 *
 * The elevation API is untrusted input: it can return fewer results than requested
 * (partial batch), more than requested, or `null` for no-data cells. Any of
 * those would silently misalign `elevations` against `route.coordinates`.
 * Short payloads are padded with the last known value (0 if there is none),
 * long payloads are truncated, and `null`/non-finite entries become 0.
 */
export const normalizeElevations = (
  elevations: ReadonlyArray<number | null | undefined>,
  expectedCount: number,
): number[] => {
  const normalized: number[] = [];
  let lastKnown = 0;

  for (let index = 0; index < expectedCount; index++) {
    if (index < elevations.length) {
      const value = elevations[index];
      lastKnown = typeof value === 'number' && Number.isFinite(value) ? value : 0;
    }
    normalized.push(lastKnown);
  }

  return normalized;
};

export const getRouteEnrichmentCacheKey = (routeId: string) =>
  `${ROUTE_ENRICHMENT_CACHE_PREFIX}${routeId}`;

export const splitCoordinatesIntoElevationBatches = (
  coordinates: Coordinate[],
  batchSize: number = ELEVATION_BATCH_LIMIT,
) => {
  const batches: Coordinate[][] = [];
  for (let index = 0; index < coordinates.length; index += batchSize) {
    batches.push(coordinates.slice(index, index + batchSize));
  }
  return batches;
};

export const inferWaterBodyType = (
  tags: Record<string, string> = {},
): WaterBodyType => {
  if (tags['waterway'] === 'river') return 'river';
  if (tags['waterway'] === 'canal') return 'canal';
  if (tags['waterway'] === 'stream') return 'stream';
  if (tags['natural'] === 'water') {
    if (tags['water'] === 'reservoir' || tags['water'] === 'basin') return 'reservoir';
    return 'lake';
  }
  return 'unknown';
};

export const getDefaultWaterWidthMeters = (waterBodyType: WaterBodyType) => {
  switch (waterBodyType) {
    case 'river':
      return 55;
    case 'canal':
      return 15;
    case 'stream':
      return 7;
    case 'lake':
    case 'reservoir':
      return 45;
    case 'open_water':
      return 120;
    default:
      return 30;
  }
};

const parseWidthMeters = (widthValue?: string) => {
  if (!widthValue) return null;
  const parsed = Number.parseFloat(widthValue);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

const getWaterAppearance = (waterBodyType: WaterBodyType) => {
  switch (waterBodyType) {
    case 'canal':
      return { waterColor: '#537a94', waveIntensity: 0.78 };
    case 'stream':
      return { waterColor: '#487d88', waveIntensity: 0.92 };
    case 'lake':
    case 'reservoir':
      return { waterColor: '#3f7ea8', waveIntensity: 0.88 };
    case 'river':
      return { waterColor: '#2f6f93', waveIntensity: 1.1 };
    case 'open_water':
      return { waterColor: '#2c6a8f', waveIntensity: 1.35 };
    default:
      return { waterColor: '#3a7aa2', waveIntensity: 1 };
  }
};

export const calculateBearingDragModifier = (bearingDelta: number) => {
  if (bearingDelta <= 5) return 1;
  const clamped = Math.min(45, Math.max(5, bearingDelta));
  return 1 + ((clamped - 5) / 40) * 0.05;
};

export const calculateBearingDeltaForSegments = (bearings: number[]) =>
  bearings.map((bearing, index) =>
    index === 0 ? 0 : normalizeBearingDelta(bearings[index - 1]!, bearing),
  );

/**
 * Running distance (m) to each point of a course, summed once per array in
 * the walk's own order, so each entry is the walk's `travelled` exactly.
 * #729 FR6: the walk from the start once per segment end cost ~44 ms of the
 * ride start's long task.
 */
const cumulativeDistances = new WeakMap<readonly Coordinate[], Float64Array>();
const cumulativeFor = (coordinates: readonly Coordinate[]): Float64Array => {
  let cum = cumulativeDistances.get(coordinates);
  if (cum && cum.length === coordinates.length) return cum;
  cum = new Float64Array(coordinates.length);
  for (let index = 1; index < coordinates.length; index++) {
    const start = coordinates[index - 1]!;
    const end = coordinates[index]!;
    cum[index] = cum[index - 1]! + distanceBetweenLatLng(start.lat, start.lng, end.lat, end.lng);
  }
  cumulativeDistances.set(coordinates, cum);
  return cum;
};

export const interpolateCoordinateAtDistance = (
  coordinates: Coordinate[],
  distanceMeters: number,
): Coordinate => {
  if (coordinates.length === 0) return { lat: 0, lng: 0 };
  if (coordinates.length === 1 || distanceMeters <= 0) return coordinates[0]!;

  const cum = cumulativeFor(coordinates);
  // The first leg whose end reaches the distance; a zero-length leg there
  // is passed over, as the walk does.
  let lo = 1;
  let hi = coordinates.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid]! >= distanceMeters) hi = mid;
    else lo = mid + 1;
  }
  for (let index = lo; index < coordinates.length; index++) {
    const start = coordinates[index - 1]!;
    const end = coordinates[index]!;
    const segmentDistance = distanceBetweenLatLng(start.lat, start.lng, end.lat, end.lng);
    if (segmentDistance > 0) {
      const t = (distanceMeters - cum[index - 1]!) / segmentDistance;
      return {
        lat: start.lat + (end.lat - start.lat) * t,
        lng: start.lng + (end.lng - start.lng) * t,
      };
    }
  }

  return coordinates[coordinates.length - 1]!;
};

export const buildBoundingBox = (
  coordinates: Coordinate[],
  marginMeters = 200,
): BoundingBox => {
  if (coordinates.length === 0) {
    throw new Error('Cannot calculate bounding box for empty coordinates');
  }

  const lats = coordinates.map((coordinate) => coordinate.lat);
  const lngs = coordinates.map((coordinate) => coordinate.lng);
  const centerLat =
    lats.reduce((total, lat) => total + lat, 0) / Math.max(1, coordinates.length);
  const latMargin = marginMeters / 111320;
  const lngMargin =
    marginMeters / (111320 * Math.max(Math.cos((centerLat * Math.PI) / 180), 0.1));

  return {
    minLat: Math.min(...lats) - latMargin,
    minLng: Math.min(...lngs) - lngMargin,
    maxLat: Math.max(...lats) + latMargin,
    maxLng: Math.max(...lngs) + lngMargin,
  };
};

export const osmTagsToSceneryProfile = mapOsmTagsToSceneryProfile;
export const osmTagsToWaterBodyType = inferWaterBodyType;
export const calculateBoundingBox = buildBoundingBox;

export const getDefaultBankWidth = (
  waterBodyType: WaterBodyType,
  osmWidth?: string,
) => {
  const parsedWidth = parseWidthMeters(osmWidth);
  if (parsedWidth !== null) return parsedWidth;

  switch (waterBodyType) {
    case 'river':
      return 55;
    case 'canal':
      return 15;
    case 'stream':
      return 7.5;
    case 'lake':
    case 'reservoir':
      return 100;
    default:
      return 40;
  }
};

/**
 * How far out water and islands are fetched (#493 FR20). Shore detection casts
 * rays as far as the rower can see (the fog's far plane, ~550 m, plus the cull
 * margin), so the water has to be mapped at least that far from the route or
 * every ray stops at the edge of the data and reads as open water.
 */
export const SHORE_QUERY_MARGIN_METERS = 650;

const bboxString = (bounds: BoundingBox) =>
  `${bounds.minLat},${bounds.minLng},${bounds.maxLat},${bounds.maxLng}`;

/** #741 FR4 — the building corridor: the route buffered by this, not its bounding box. */
export const SCENERY_CORRIDOR_METERS = 300;
/** #1146 FR3 — paths further out than this are not the river's towpath. */
export const TOWPATH_CORRIDOR_METERS = 150;
const CORRIDOR_SPACING_METERS = 100;
const CORRIDOR_MAX_POINTS = 200;

/**
 * The route thinned for an Overpass `around` polyline: a point at least every
 * `CORRIDOR_SPACING_METERS` (more often on a long route, to stay under
 * `CORRIDOR_MAX_POINTS`), always keeping both ends. `around` buffers the
 * segments between the points, so the thinning loses no coverage.
 */
export const corridorPolyline = (coordinates: Coordinate[]): string => {
  if (coordinates.length === 0) return '';
  let total = 0;
  for (let i = 1; i < coordinates.length; i += 1) {
    const a = coordinates[i - 1];
    const b = coordinates[i];
    total += distanceBetweenLatLng(a!.lat, a!.lng, b!.lat, b!.lng);
  }
  const spacing = Math.max(CORRIDOR_SPACING_METERS, total / (CORRIDOR_MAX_POINTS - 2));
  const kept: Coordinate[] = [coordinates[0]!];
  let since = 0;
  for (let i = 1; i < coordinates.length; i += 1) {
    const a = coordinates[i - 1];
    const b = coordinates[i];
    since += distanceBetweenLatLng(a!.lat, a!.lng, b!.lat, b!.lng);
    const last = i === coordinates.length - 1;
    if (since >= spacing || last) {
      kept.push(b!);
      since = 0;
    }
  }
  const round = (n: number) => Math.round(n * 1e6) / 1e6;
  return kept.map((c) => `${round(c.lat)},${round(c.lng)}`).join(',');
};

/**
 * #741 FR4 (a) — the water query: water areas, waterways, the coast, islands
 * and piers, out to `SHORE_QUERY_MARGIN_METERS` for shore detection (#493).
 * Small and fast, so the water can be drawn before the rest arrives. Built in
 * `overpassWaterCache`, which shares its answer with the waterway walk (#752).
 */
export const buildOverpassWaterQuery = (coordinates: Coordinate[]) =>
  buildWaterQueryForBox(buildBoundingBox(coordinates, SHORE_QUERY_MARGIN_METERS));

/**
 * #741 FR4 (b) — the scenery query. Buildings and bridges come from the
 * corridor `SCENERY_CORRIDOR_METERS` either side of the route rather than its
 * bounding box: on a lake lap or a looping river the box is mostly town the
 * rower never sees, and buildings are the bulk of the payload. Land use,
 * natural and leisure areas stay on the 200 m box, because `around` only
 * matches an area whose outline comes near the route, and the park or wood
 * a river runs through is often outlined far from it.
 */
export const buildOverpassSceneryQuery = (coordinates: Coordinate[]) => {
  const bbox = bboxString(buildBoundingBox(coordinates));
  const polyline = corridorPolyline(coordinates);
  const corridor = `around:${SCENERY_CORRIDOR_METERS},${polyline}`;
  const towpathCorridor = `around:${TOWPATH_CORRIDOR_METERS},${polyline}`;
  return `
[out:json][timeout:30];
(
  way["building"](${corridor});
  relation["building"](${corridor});
  // Bridges over the route, for Tier C placement (#232), and the roads and
  // railways that meet each deck, for its approach ramps (#1323).
  way["bridge"](${corridor})->.bridges;
  .bridges;
  node(w.bridges)->.bridgeNodes;
  way(bn.bridgeNodes)["highway"];
  way(bn.bridgeNodes)["railway"];
  // Towpaths beside the route, for the bank-side figures (#1146 FR3).
  way["highway"~"^(footway|path|cycleway)$"](${towpathCorridor});
  way["highway"~"^(residential|service|living_street|unclassified|track|pedestrian|steps|tertiary|secondary|primary)$"](${towpathCorridor});
  way["amenity"="parking"](${towpathCorridor});
  // Rowing clubs by the water, named on the ride and alive at the start (#1146 FR6, FR7).
  nwr["sport"~"rowing"](${corridor});
  // Landmarks a rower would name, for the coverage report (#1194 FR1).
  nwr["man_made"~"^(tower|lighthouse|chimney)$"](${corridor});
  nwr["historic"](${corridor});
  nwr["tourism"="attraction"](${corridor});
  nwr["amenity"="place_of_worship"](${corridor});
  way["landuse"](${bbox});
  relation["landuse"](${bbox});
  way["natural"](${bbox});
  relation["natural"](${bbox});
  way["leisure"](${bbox});
  relation["leisure"](${bbox});
  node["natural"](${bbox});
  node["waterway"](${bbox});
);
out geom qt;
`;
};

/** Both responses as one element list, each element (by type and id) once. */
export const mergeOverpassElements = (...lists: OverpassElement[][]): OverpassElement[] => {
  const seen = new Set<string>();
  const out: OverpassElement[] = [];
  for (const list of lists) {
    for (const element of list) {
      if (element.id === undefined) {
        out.push(element);
        continue;
      }
      const key = `${element.type}/${element.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(element);
    }
  }
  return out;
};

const getElementBounds = (element: OverpassElement): BoundingBox | null => {
  if (element.bounds) {
    return {
      minLat: element.bounds.minlat,
      minLng: element.bounds.minlon,
      maxLat: element.bounds.maxlat,
      maxLng: element.bounds.maxlon,
    };
  }

  if (element.geometry && element.geometry.length > 0) {
    return buildBoundingBox(
      element.geometry.map((point) => ({ lat: point.lat, lng: point.lon })),
      0,
    );
  }

  if (Number.isFinite(element.lat) && Number.isFinite(element.lon)) {
    return {
      minLat: element.lat!,
      minLng: element.lon!,
      maxLat: element.lat!,
      maxLng: element.lon!,
    };
  }

  return null;
};

const boundsOverlap = (a: BoundingBox, b: BoundingBox) =>
  a.minLat <= b.maxLat && a.maxLat >= b.minLat && a.minLng <= b.maxLng && a.maxLng >= b.minLng;

/**
 * The elements inside the original 200 m query box. Water and islands are now
 * fetched further out for shore detection (#493); the bbox-based segment
 * profiles and crossings keep seeing only what they saw before.
 */
export const elementsNearRoute = (coordinates: Coordinate[], elements: OverpassElement[]) => {
  const near = buildBoundingBox(coordinates);
  return elements.filter((element) => {
    const bounds = getElementBounds(element);
    return bounds !== null && boundsOverlap(bounds, near);
  });
};

const pointInBounds = (coordinate: Coordinate, bounds: BoundingBox) =>
  coordinate.lat >= bounds.minLat &&
  coordinate.lat <= bounds.maxLat &&
  coordinate.lng >= bounds.minLng &&
  coordinate.lng <= bounds.maxLng;

const findNearestFeature = (
  coordinate: Coordinate,
  elements: OverpassElement[],
): OverpassElement | null => {
  let nearest: OverpassElement | null = null;
  let nearestDistance = Number.POSITIVE_INFINITY;

  for (const element of elements) {
    const bounds = getElementBounds(element);
    if (!bounds) continue;
    if (pointInBounds(coordinate, bounds)) return element;

    const center = {
      lat: (bounds.minLat + bounds.maxLat) / 2,
      lng: (bounds.minLng + bounds.maxLng) / 2,
    };
    const distance = distanceBetweenLatLng(
      coordinate.lat,
      coordinate.lng,
      center.lat,
      center.lng,
    );
    if (distance < nearestDistance) {
      nearest = element;
      nearestDistance = distance;
    }
  }

  return nearestDistance <= 250 ? nearest : null;
};

const inferFallbackSceneryProfile = (route: WaterRoute): SceneryProfile => {
  if (route.tags.includes('forest')) return 'forest';
  if (route.tags.includes('lake')) return 'beach';
  if (route.tags.includes('urban')) return 'commercial';
  if (route.tags.includes('meadow')) return 'farmland';
  return 'fallback';
};

/**
 * #712 FR3 — biome words recognised in `route.tags` for the tag-ordered
 * fallback schedule. The map is intentionally narrow: only tags that unambiguously
 * stand for a biome count, so a curator who writes `tags: ['river', 'forest',
 * 'meadow', 'village', 'lake']` gets a four-biome schedule split evenly across
 * the route (river / lake / canal here only set the water body, not the bank).
 */
const BIOME_TAG_PROFILES: Record<string, SceneryProfile> = {
  forest: 'forest',
  woodland: 'woodland',
  scrub: 'scrub',
  meadow: 'farmland',
  farmland: 'farmland',
  orchard: 'orchard',
  park: 'parkland',
  parkland: 'parkland',
  village: 'village',
  town: 'town',
  city: 'small-city',
  urban: 'commercial',
  residential: 'residential',
  beach: 'beach',
  wetland: 'wetland',
};

/**
 * #712 FR4 / Phase 2 — default on. The fallback schedule is a strict
 * superset: routes with zero or one biome tag read identically to today's single-tag fallback (AC7). Set
 * `globalThis.__VIRTUALROW_RICH_BIOMES = false` from a test or a repro to
 * force the legacy single-profile behaviour.
 */
const isRichBiomesEnabled = (): boolean => {
  const g = globalThis as unknown as { __VIRTUALROW_RICH_BIOMES?: boolean };
  return g.__VIRTUALROW_RICH_BIOMES !== false;
};

/**
 * #712 FR3 / #1184 FR2 — return the per-segment profile for `startMeters..endMeters`.
 *
 * Priority (#1203 retired the demo-only `sceneryOverrides` step):
 *   1. {@link seededBiomeScheduleFor} — reaches of 300-900 m drawn from a
 *      six-biome pool, seeded by route id. Any biome tags on the route go
 *      first in the pool so a curator's tags still influence the mix,
 *      without forcing one equal-split band per tag.
 *   2. `inferFallbackSceneryProfile(route)` — today's single-tag result,
 *      used only when the rich-biomes flag is explicitly off.
 *
 * Step 1 (`__VIRTUALROW_RICH_BIOMES !== false`, default on) replaces the
 * #712 phase-1 equal-tag-bands behaviour: 1–2 km bands on a 7 km route
 * left the middle distance looking the same at 500 m as at 6 000 m
 * (#1184). Seeded-by-route-id keeps the sequence deterministic so
 * Playwright baselines reproduce.
 */
const scheduleCache = new Map<string, readonly BiomeReach[]>();
export const resetSeededBiomeScheduleCache = (): void => scheduleCache.clear();

export const fallbackProfileForSegment = (
  route: WaterRoute,
  startMeters: number,
  endMeters: number,
  totalDistance: number,
): SceneryProfile => {
  if (!isRichBiomesEnabled()) return inferFallbackSceneryProfile(route);
  const mid = (startMeters + endMeters) / 2;
  if (totalDistance > 0) {
    const key = `${route.id}|${Math.round(totalDistance)}`;
    let schedule = scheduleCache.get(key);
    if (!schedule) {
      const tagBiomes = route.tags
        .map((t) => BIOME_TAG_PROFILES[t])
        .filter((p): p is SceneryProfile => !!p);
      schedule = seededBiomeScheduleFor(route.id, totalDistance, tagBiomes);
      scheduleCache.set(key, schedule);
    }
    const profile = profileAt(schedule, mid);
    if (profile) return profile;
  }
  return inferFallbackSceneryProfile(route);
};

const inferRouteWaterBodyType = (route: WaterRoute): WaterBodyType =>
  // Tags are the curated signal: an explicit tag always wins over the name
  // (AC5.2). rownative writes the classified type as a tag at import time
  // (#413, AC4.1), so a course imported before that reaches the name
  // fallback and is corrected in place. One resolver for the scene and the
  // fallback enrichment (#755 FR1).
  resolveWaterType(route).waterType;

/**
 * Pull OSM building footprints out of the elements returned by Overpass
 * (#549 slice 4). Both `way["building"]` and the outer ring of
 * `relation["building"]` are handled; relations use the member tagged
 * `outer`. Returned footprints are filtered to at least 4 points and a
 * sensible square-metre area so a stub way or a 1 m sliver doesn't
 * dominate the pool.
 */
export const buildingsFromElements = (
  elements: OverpassElement[],
): OsmBuilding[] => {
  const parseHeight = (tags: Record<string, string> | undefined): number | undefined => {
    if (!tags) return undefined;
    const raw = tags['height'] ?? tags['building:height'];
    if (raw) {
      const n = Number.parseFloat(raw);
      if (Number.isFinite(n) && n > 0) return n;
    }
    const levels = tags['building:levels'] ?? tags['levels'];
    if (levels) {
      const n = Number.parseFloat(levels);
      if (Number.isFinite(n) && n > 0) return n * 3;
    }
    return undefined;
  };
  const toFootprint = (points: OverpassGeometryPoint[] | undefined): Coordinate[] => {
    if (!points || points.length < 3) return [];
    return points.map((p) => ({ lat: p.lat, lng: p.lon }));
  };
  // #1194 FR3 — the look OSM tags, carried to the kit chooser when present.
  const lookOf = (tags: Record<string, string> | undefined) => {
    const roofShape = tags?.['roof:shape'];
    const colour = tags?.['building:colour'] ?? tags?.['colour'];
    const material = tags?.['building:material'];
    return { ...(roofShape ? { roofShape } : {}), ...(colour ? { colour } : {}), ...(material ? { material } : {}) };
  };
  const out: OsmBuilding[] = [];
  for (const element of elements) {
    const kind = element.tags?.['building'];
    if (!kind) continue;
    if (element.type === 'way') {
      const footprint = toFootprint(element.geometry);
      if (footprint.length >= 3) out.push({ footprint, heightMeters: parseHeight(element.tags), kind, ...lookOf(element.tags) });
    } else if (element.type === 'relation') {
      for (const member of element.members ?? []) {
        if (member.role !== 'outer') continue;
        const footprint = toFootprint(member.geometry);
        if (footprint.length >= 3) {
          out.push({ footprint, heightMeters: parseHeight(element.tags), kind, ...lookOf(element.tags) });
        }
      }
    }
  }
  return out;
};

export const createFallbackRouteEnrichment = (
  route: WaterRoute,
): RouteEnrichmentData => {
  const waterBodyType = inferRouteWaterBodyType(route);
  const totalDistance = routeTotalDistanceMeters(route.coordinates);
  const segmentCount = Math.max(1, Math.ceil(totalDistance / ROUTE_SEGMENT_LENGTH_METERS));
  const widthMeters = getDefaultWaterWidthMeters(waterBodyType);
  const segmentProfiles: RouteSegmentEnrichment[] = [];

  for (let index = 0; index < segmentCount; index++) {
    const startMeters = index * ROUTE_SEGMENT_LENGTH_METERS;
    const endMeters = Math.min(totalDistance, startMeters + ROUTE_SEGMENT_LENGTH_METERS);
    const sceneryProfile = fallbackProfileForSegment(route, startMeters, endMeters, totalDistance);
    const profileConfig = SCENERY_PROFILE_CONFIG[sceneryProfile];
    const startCoord = interpolateCoordinateAtDistance(route.coordinates, startMeters);
    const endCoord = interpolateCoordinateAtDistance(route.coordinates, endMeters);
    const bearing = calculateBearing(
      startCoord.lat,
      startCoord.lng,
      endCoord.lat,
      endCoord.lng,
    );
    const previousBearing =
      segmentProfiles[segmentProfiles.length - 1]?.bearing ?? bearing;
    const bearingDelta =
      index === 0 ? 0 : normalizeBearingDelta(previousBearing, bearing);

    segmentProfiles.push({
      index,
      startMeters,
      endMeters,
      sceneryProfile,
      waterWidthMeters: widthMeters,
      dragMultiplier: calculateBearingDragModifier(bearingDelta),
      bearing,
      bearingDelta,
      ...profileConfig,
    });
  }

  return {
    routeId: route.id,
    elevations: route.coordinates.map(() => 0),
    segmentProfiles,
    waterBodyType,
    waterWidthMeters: widthMeters,
    ...getWaterAppearance(waterBodyType),
    fetchedAt: Date.now(),
    enrichmentSource: 'fallback',
    source: 'fallback',
  };
};

/** NFR3: the most one route's cache entry may take, in UTF-16 code units. */
export const ROUTE_ENRICHMENT_STORAGE_BUDGET = 128 * 1024;

const roundTo = (value: number, places: number) => {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
};

const roundShore = (value: number | null | undefined) =>
  typeof value === 'number' ? roundTo(value, 1) : value;

/**
 * The stored form of a route's enrichment (#493 NFR3). Each segment drops the
 * densities its scenery profile already gives (restored on load), and its
 * bearings and widths keep a hundredth of a degree and a tenth of a metre, far
 * finer than anything drawn from them. A 22 km river was over budget without it.
 */
const DERIVED_SEGMENT_FIELDS = ['treeDensity', 'vegetationDensity', 'buildingDensity', 'objectScale'] as const;

const compactForStorage = (data: RouteEnrichmentData): RouteEnrichmentData => ({
  ...data,
  segmentProfiles: data.segmentProfiles.map((segment) => {
    const compact: Partial<RouteSegmentEnrichment> = {
      ...segment,
      waterWidthMeters: roundTo(segment.waterWidthMeters, 1),
      bearing: roundTo(segment.bearing, 2),
      bearingDelta: roundTo(segment.bearingDelta, 2),
      ...('leftShoreMeters' in segment && { leftShoreMeters: roundShore(segment.leftShoreMeters) }),
      ...('rightShoreMeters' in segment && { rightShoreMeters: roundShore(segment.rightShoreMeters) }),
    };
    for (const key of DERIVED_SEGMENT_FIELDS) delete compact[key];
    return compact as RouteSegmentEnrichment;
  }),
});

const LAKE_STORE_FLOOR_VERTICES = 256;

/**
 * The entry as JSON, within `ROUTE_ENRICHMENT_STORAGE_BUDGET` where it can be:
 * a route over budget keeps fewer lake outlines, the ones farthest from the
 * route going first, then slims the ones left, rather than lose detection
 * (NFR3). An entry still over budget is written whole; the browser's own quota
 * decides whether it fits.
 */
const serializeWithinBudget = (savedAt: number, { groundWays, ...data }: RouteEnrichmentData, route: Coordinate[]) => {
  const ways = groundWays ? packWays(groundWays) : undefined;
  const serialize = (candidate: RouteEnrichmentData) =>
    JSON.stringify({
      savedAt,
      data: candidate,
      overpassCheck: ROUTE_ENRICHMENT_OVERPASS_CHECK,
      ...(ways ? { ways } : {}),
    } satisfies CachedRouteEnrichment);
  let json = serialize(data);
  if (json.length <= ROUTE_ENRICHMENT_STORAGE_BUDGET) return json;

  // #1149 — a grid index, not every vertex against every route point: the
  // brute force was two-thirds of a 4x-throttled boot on the Charles demo.
  const routeIndex = createRouteDistanceIndex(route);
  const distanceToRoute = (vertices: Coordinate[]) => routeIndex.distanceTo(vertices);

  // #1040 FR7 — on a route with hundreds of OSM buildings (`osm/61.json`
  // after the building-rich re-record), the lake trim below leaves the
  // entry over budget. Trim buildings the same way lakes are: farthest
  // from the route first.
  let buildings = data.buildings;
  if (json.length > ROUTE_ENRICHMENT_STORAGE_BUDGET && buildings && buildings.length > 0) {
    const nearestFirst = buildings
      .map((b) => ({ b, distance: distanceToRoute(b.footprint) }))
      .sort((a, c) => a.distance - c.distance)
      .map(({ b }) => b);
    buildings = nearestFirst;
    while (json.length > ROUTE_ENRICHMENT_STORAGE_BUDGET && buildings.length > 0) {
      buildings = buildings.slice(0, Math.max(0, buildings.length - Math.max(1, Math.ceil(buildings.length / 8))));
      json = serialize({ ...data, buildings });
    }
  }

  const lakes = data.lakes;
  if (json.length <= ROUTE_ENRICHMENT_STORAGE_BUDGET || !lakes) return json;

  const distanceLakeToRoute = (lake: LakePolygon) => distanceToRoute(lake.outer);
  const nearestFirst = lakes.polygons
    .map((lake) => ({ lake, distance: distanceLakeToRoute(lake) }))
    .sort((a, b) => a.distance - b.distance)
    .map(({ lake }) => lake);
  let polygons = nearestFirst;
  let cap = LAKE_POLYGON_STORE_VERTICES;
  while (json.length > ROUTE_ENRICHMENT_STORAGE_BUDGET) {
    if (polygons.length > 1) {
      polygons = polygons.slice(0, -1);
    } else if (cap > LAKE_STORE_FLOOR_VERTICES) {
      cap /= 2;
      polygons = lakePolygonsForTier(polygons, cap, route);
    } else {
      break;
    }
    json = serialize({ ...data, ...(buildings ? { buildings } : {}), lakes: { ...lakes, polygons } });
  }
  return json;
};

export const loadCachedRouteEnrichment = (
  routeId: string,
  storage: Storage | null = defaultStorage(),
): CacheLookupResult => {
  if (!storage) {
    return { data: null, stale: false };
  }

  try {
    const raw = storage.getItem(getRouteEnrichmentCacheKey(routeId));
    if (!raw) return { data: null, stale: false };
    const parsed = JSON.parse(raw) as CachedRouteEnrichment;
    if (!parsed?.data || typeof parsed.savedAt !== 'number') {
      return { data: null, stale: false };
    }
    const checked = parsed.overpassCheck === ROUTE_ENRICHMENT_OVERPASS_CHECK;
    if (!checked && looksLikeEmptyOverpassAnswer(parsed.data)) {
      return { data: null, stale: false };
    }
    const stale = !checked || Date.now() - parsed.savedAt > ROUTE_ENRICHMENT_CACHE_TTL_MS;
    return {
      data: {
        ...parsed.data,
        ...(typeof parsed.ways === 'string' ? { groundWays: unpackWays(parsed.ways) } : {}),
        segmentProfiles: parsed.data.segmentProfiles.map((segment) => ({
          ...SCENERY_PROFILE_CONFIG[segment.sceneryProfile],
          ...segment,
        })),
        source: 'cache',
      },
      stale,
    };
  } catch {
    return { data: null, stale: false };
  }
};

/** How long a deferred cache write may wait for idle, ms. */
export const CACHE_WRITE_IDLE_TIMEOUT_MS = 5000;

/**
 * #729 FR6 — run a cache write at the browser's next idle moment (within
 * {@link CACHE_WRITE_IDLE_TIMEOUT_MS}), or at once where there is no
 * `requestIdleCallback` (jsdom, older Safari). The ride start's long task
 * carried the enrichment's write, ~28 ms.
 */
export const scheduleCacheWrite = (
  write: () => void,
  host: { requestIdleCallback?: (callback: () => void, options: { timeout: number }) => unknown } = globalThis,
): void => {
  const idle = host.requestIdleCallback;
  if (typeof idle === 'function') idle.call(host, write, { timeout: CACHE_WRITE_IDLE_TIMEOUT_MS });
  else write();
};

export const saveCachedRouteEnrichment = (
  routeId: string,
  data: RouteEnrichmentData,
  storage: Storage | null = defaultStorage(),
  route: Coordinate[] = [],
) => {
  if (!storage) return;
  const savedAt = Date.now();
  try {
    storage.setItem(getRouteEnrichmentCacheKey(routeId), serializeWithinBudget(savedAt, compactForStorage(data), route));
  } catch {
    return;
  }
};

export const getDragMultiplierForProgress = (
  segmentProfiles: RouteSegmentEnrichment[] | undefined,
  progress: number,
) => {
  if (!segmentProfiles || segmentProfiles.length === 0) return 1;

  const clampedProgress = Math.max(0, Math.min(1, progress));
  const lastIndex = segmentProfiles.length - 1;
  const scaledIndex = clampedProgress * lastIndex;
  const lowerIndex = Math.floor(scaledIndex);
  const upperIndex = Math.min(lastIndex, lowerIndex + 1);
  const blend = scaledIndex - lowerIndex;

  const lower = segmentProfiles[lowerIndex];
  const upper = segmentProfiles[upperIndex];
  return lower!.dragMultiplier + (upper!.dragMultiplier - lower!.dragMultiplier) * blend;
};

// ============================================================================
// TERRAIN RELIEF (#202)
// ----------------------------------------------------------------------------
// `elevations` holds one metre value per route coordinate, straight from
// OpenTopoData. These helpers turn that into the height the 3D scene draws so
// that a lowland river and an alpine course no longer render identically.
// ============================================================================

/**
 * Real metres of elevation per scene unit of height.
 *
 * The scene renders horizontal distance at `SCENE_SCALE` (1 unit = 1 m). Using
 * that same factor vertically would put a 60 m valley side 6 units above a boat
 * that is half a unit wide, walling the rower into a trench. Relief is
 * therefore compressed relative to the horizontal scale — the goal is for the
 * shape of the terrain to read as the route's own, not to be survey-accurate.
 */
/**
 * Confirmed (#214 A4): at 0.02 a 100 m river drop becomes 2 scene units
 * against banks that are 60 units wide — a gentle ~1.9 degree slope. The
 * ceiling kicks in at 400 m of real-world relief, which is well beyond any
 * navigable waterway. Tested against the Danube gorge profile (290 m range)
 * and the Cam (< 10 m range); both look plausible.
 */
export const TERRAIN_RELIEF_SCALE = 0.02;

/**
 * Ceiling on relief, in scene units, so a mountain course stays rowable.
 * At RIVERBANK_WIDTH = 60, 8 scene units is a ~7.6 degree incline — enough
 * to read as hilly without walling in the rower.
 */
export const MAX_TERRAIN_RELIEF_SCENE_UNITS = 8;

export interface TerrainProfile {
  /**
   * Height above the route's own lowest point, in scene units, one entry per
   * elevation sample. Anchored to the route minimum rather than sea level so a
   * course at 1,500 m does not float the whole scene into the sky.
   */
  relief: number[];
  /** Raw elevation span of the route, in metres, before compression. */
  rangeMeters: number;
}

/** A route with no usable elevation data renders exactly as it did before. */
export const FLAT_TERRAIN_PROFILE: TerrainProfile = { relief: [], rangeMeters: 0 };

/**
 * #1184 FR5 — half the height range of the procedural bank relief, metres:
 * a route with no elevation data gets land that rolls ±1.5 m about a 1.5 m
 * mean (0–3 m above the flat bank), so the bank strip is not a plane. The
 * ±8 m by 400 m part of FR5 waits for land past the 60 m strip (#762, the maintainer
 * 12-12).
 */
export const PROCEDURAL_RELIEF_METRES = 1.5;
/** The procedural relief is sampled this often along the route, metres. */
export const PROCEDURAL_RELIEF_SAMPLE_METRES = 10;
/** Its two swells, metres: a long rise and fall with a shorter one on it. */
const PROCEDURAL_RELIEF_WAVES: ReadonlyArray<readonly [wavelength: number, weight: number, phase: number]> = [
  [230, 0.6, 1.3],
  [97, 0.4, 4.1],
];

/**
 * #1184 FR5 — gentle procedural relief for a route `lengthMetres` long:
 * a function of metres along the route only, so every caller that knows
 * the route's length reads the same land. Pure.
 */
export const proceduralTerrainProfile = (lengthMetres: number): TerrainProfile => {
  if (!(lengthMetres > 0)) return FLAT_TERRAIN_PROFILE;
  const n = Math.max(2, Math.ceil(lengthMetres / PROCEDURAL_RELIEF_SAMPLE_METRES) + 1);
  const relief = Array.from({ length: n }, (_, i) => {
    const along = (i / (n - 1)) * lengthMetres;
    let swell = 0;
    for (const [wavelength, weight, phase] of PROCEDURAL_RELIEF_WAVES) {
      swell += weight * Math.sin((2 * Math.PI * along) / wavelength + phase);
    }
    return PROCEDURAL_RELIEF_METRES * (1 + swell);
  });
  return { relief, rangeMeters: 0 };
};

/**
 * The land's height along the route from its elevation samples. With no
 * usable relief in them, a caller that passes the route's `lengthMetres`
 * gets {@link proceduralTerrainProfile} (#1184 FR5); one that does not
 * (far landforms, which stand past the bank strip on the flat ground
 * plane) gets {@link FLAT_TERRAIN_PROFILE}.
 */
export const buildTerrainProfile = (
  elevations: ReadonlyArray<number> | undefined | null,
  lengthMetres?: number,
): TerrainProfile => {
  const measured = measuredTerrainProfile(elevations);
  return measured.relief.length === 0 && lengthMetres !== undefined ? proceduralTerrainProfile(lengthMetres) : measured;
};

const measuredTerrainProfile = (
  elevations: ReadonlyArray<number> | undefined | null,
): TerrainProfile => {
  if (!elevations || elevations.length === 0) return FLAT_TERRAIN_PROFILE;

  const finite = elevations.filter((value) => Number.isFinite(value));
  if (finite.length === 0) return FLAT_TERRAIN_PROFILE;

  const min = Math.min(...finite);
  const max = Math.max(...finite);
  const rangeMeters = max - min;

  // The fallback enrichment fills `elevations` with zeros, and OpenTopoData
  // returns a flat profile for genuinely flat water. Both mean "no relief to
  // draw", which keeps those scenes byte-for-byte what they were before.
  if (rangeMeters === 0) return FLAT_TERRAIN_PROFILE;

  const relief = elevations.map((value) => {
    if (!Number.isFinite(value)) return 0;
    const scaled = (value - min) * TERRAIN_RELIEF_SCALE;
    return Math.max(0, Math.min(MAX_TERRAIN_RELIEF_SCENE_UNITS, scaled));
  });

  return { relief, rangeMeters };
};

/**
 * Height of the land at a point along the route, in scene units. Interpolates
 * between samples so 200-segment bank geometry reads smoothly off a profile of
 * a couple of hundred coordinates.
 */
export const getTerrainReliefForProgress = (
  profile: TerrainProfile | undefined | null,
  progress: number,
): number => {
  const relief = profile?.relief;
  if (!relief || relief.length === 0) return 0;
  if (relief.length === 1) return relief[0]!;

  const safeProgress = Number.isFinite(progress) ? progress : 0;
  const clampedProgress = Math.max(0, Math.min(1, safeProgress));
  const lastIndex = relief.length - 1;
  const scaledIndex = clampedProgress * lastIndex;
  const lowerIndex = Math.floor(scaledIndex);
  const upperIndex = Math.min(lastIndex, lowerIndex + 1);
  const blend = scaledIndex - lowerIndex;

  return relief[lowerIndex]! + (relief[upperIndex]! - relief[lowerIndex]!) * blend;
};

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

/** A side's shore from the on-water samples: their median, or open when most see none. */
const measuredSide = (water: DetectedSample[], side: 'leftShoreMeters' | 'rightShoreMeters') => {
  const seen = water.map((sample) => sample[side]).filter((value): value is number => value !== null);
  return seen.length * 2 < water.length ? null : median(seen);
};

/** A side's land from the on-water samples: the profile most of them found, ties to the first by name. */
const commonestLand = (water: DetectedSample[], side: 'leftLand' | 'rightLand'): SceneryProfile | undefined => {
  const counts = new Map<SceneryProfile, number>();
  for (const sample of water) {
    const land = sample[side];
    if (land) counts.set(land, (counts.get(land) ?? 0) + 1);
  }
  return [...counts].sort(([a, countA], [b, countB]) => countB - countA || (a < b ? -1 : 1))[0]?.[0];
};

/** The detection samples that fall in segment `index`; the last segment keeps its end. */
const samplesIn = (segmentProfiles: RouteSegmentEnrichment[], index: number, samples: DetectedSample[]) => {
  const { startMeters, endMeters } = segmentProfiles[index]!;
  const last = index === segmentProfiles.length - 1;
  return samples.filter(
    ({ distanceMeters }) => distanceMeters >= startMeters && (distanceMeters < endMeters || (last && distanceMeters <= endMeters)),
  );
};

const mostlyLake = (water: DetectedSample[], lakeIds: ReadonlySet<string>) =>
  water.filter(({ featureId }) => featureId !== undefined && lakeIds.has(featureId)).length * 2 > water.length;

/** Most route samples on land a lake route keeps for its diagnostics (FR22, NFR3). */
const OFF_WATER_KEPT = 50;

/**
 * The samples on land, past the drift tolerance, in segments that are
 * otherwise on the lake (#493 FR8, D21): where the lake's outline and the
 * route disagree. Kept so a bad route or bad mapping can be found and fixed
 * at the source.
 */
export const lakeLandSamples = (
  segmentProfiles: RouteSegmentEnrichment[],
  samples: DetectedSample[],
  lakeIds: ReadonlySet<string>,
): Coordinate[] =>
  segmentProfiles
    .flatMap((_, index) => {
      const here = samplesIn(segmentProfiles, index, samples);
      return mostlyLake(here.filter(({ kind }) => kind === 'water'), lakeIds)
        ? here.filter(({ kind }) => kind === 'land').map(({ coordinate }) => coordinate)
        : [];
    })
    .slice(0, OFF_WATER_KEPT);

/**
 * Puts the measured shore distances on each segment (#493 FR16), and the
 * land beyond each shore (FR18). The width
 * becomes the shore-to-shore distance wherever both sides found one; the
 * guessed width stays where a side is open or nothing was on water (D24).
 */
export const applyMeasuredShores = (
  segmentProfiles: RouteSegmentEnrichment[],
  samples: DetectedSample[],
  lakeIds: ReadonlySet<string> = new Set(),
): RouteSegmentEnrichment[] =>
  segmentProfiles.map((profile, index) => {
    const here = samplesIn(segmentProfiles, index, samples);
    const water = here.filter(({ kind }) => kind === 'water');
    if (water.length === 0) return profile;
    const leftShoreMeters = measuredSide(water, 'leftShoreMeters');
    const rightShoreMeters = measuredSide(water, 'rightShoreMeters');
    const leftSceneryProfile = commonestLand(water, 'leftLand');
    const rightSceneryProfile = commonestLand(water, 'rightLand');
    // D5 a: most of the segment's water is the lake. FR8, D21 ii: a sample on
    // land past the drift tolerance keeps the ribbon on this segment, so the
    // boat is never drawn on land.
    const onLake = mostlyLake(water, lakeIds) && !here.some(({ kind }) => kind === 'land');
    return {
      ...profile,
      ...(onLake && { onLake: true as const }),
      leftShoreMeters,
      rightShoreMeters,
      ...(leftSceneryProfile && { leftSceneryProfile }),
      ...(rightSceneryProfile && { rightSceneryProfile }),
      waterWidthMeters:
        leftShoreMeters !== null && rightShoreMeters !== null
          ? leftShoreMeters! + rightShoreMeters!
          : profile.waterWidthMeters,
    };
  });

const LAKE_ROUTE_TYPES: ReadonlySet<WaterBodyType> = new Set(['lake', 'reservoir']);

/**
 * The lake to draw on a lake or reservoir route (#493 Phase 3, D2 a): the
 * outlines detection kept, at the median elevation of the route points on the
 * lake segments (D11 a), or of the whole route if none is marked. A route that
 * resolved to another type, a route tag over OSM for one, draws no lake.
 */
export const lakeSurfaceFor = (
  waterBodyType: WaterBodyType,
  polygons: LakePolygon[],
  coordinates: Coordinate[],
  elevations: ReadonlyArray<number>,
  segmentProfiles: RouteSegmentEnrichment[],
  offWater: Coordinate[] = [],
): { lakes?: LakeSurface } => {
  if (!LAKE_ROUTE_TYPES.has(waterBodyType) || polygons.length === 0) return {};
  const lakeSpans = segmentProfiles.filter((profile) => profile.onLake);
  let distance = 0;
  const onLake: number[] = [];
  coordinates.forEach((coordinate, index) => {
    if (index > 0) {
      const previous = coordinates[index - 1];
      distance += distanceBetweenLatLng(previous!.lat, previous!.lng, coordinate.lat, coordinate.lng);
    }
    const elevation = elevations[index];
    if (!Number.isFinite(elevation)) return;
    if (lakeSpans.length === 0 || lakeSpans.some((span) => distance >= span.startMeters && distance <= span.endMeters)) {
      onLake.push(elevation!);
    }
  });
  return {
    lakes: {
      polygons,
      elevationMeters: (onLake.length > 0 ? median(onLake) : 0)!,
      ...(offWater.length > 0 && { offWater }),
    },
  };
};

/** Where the water ends either side of the route, in scene units from the centreline. */
export interface WaterEdges {
  left: number;
  right: number;
}

const sideMeters = (profile: RouteSegmentEnrichment, side: 'leftShoreMeters' | 'rightShoreMeters') => {
  const measured = profile[side];
  if (measured === undefined) return profile.waterWidthMeters / 2;
  return measured === null ? SHORE_RAY_LIMIT_METERS : measured;
};

/**
 * The water's edge on each side at `progress` (#493 D19 c): at the measured
 * shore where there is one, out to the ray limit where a side is open, and
 * half the width either side where nothing was measured. Each side is floored
 * at half the navigable width, so the blades stay over water however close to
 * one bank the route runs (#271).
 */
export const getWaterEdgesSceneUnitsForProgress = (
  segmentProfiles: RouteSegmentEnrichment[] | undefined,
  fallbackWidthMeters: number,
  progress: number,
): WaterEdges => {
  const floor = MIN_NAVIGABLE_WIDTH_METERS / 2;
  const clamp = (meters: number) =>
    (Number.isFinite(meters) ? Math.max(meters, floor) : floor) * SCENE_SCALE;
  if (!segmentProfiles || segmentProfiles.length === 0) {
    const half = fallbackWidthMeters / 2;
    return { left: clamp(half), right: clamp(half) };
  }

  const clampedProgress = Math.max(0, Math.min(1, progress));
  const lastIndex = segmentProfiles.length - 1;
  const scaledIndex = clampedProgress * lastIndex;
  const lower = segmentProfiles[Math.floor(scaledIndex)];
  const upper = segmentProfiles[Math.min(lastIndex, Math.floor(scaledIndex) + 1)];
  const blend = scaledIndex - Math.floor(scaledIndex);
  const at = (side: 'leftShoreMeters' | 'rightShoreMeters') =>
    sideMeters(lower!, side) + (sideMeters(upper!, side) - sideMeters(lower!, side)) * blend;
  return { left: clamp(at('leftShoreMeters')), right: clamp(at('rightShoreMeters')) };
};

/**
 * What OSM detection found for the route (#493 FR22), as one telemetry line, so
 * a course that looks wrong can be reported without a debugger. `null` for
 * fallback data, which had no detection.
 */
export const waterDetectionTelemetry = (
  enrichment: RouteEnrichmentData | null | undefined,
): Record<string, unknown> | null => {
  if (!enrichment || enrichment.source === 'fallback') return null;
  const polygons = enrichment.lakes?.polygons ?? [];
  return {
    waterBodyType: enrichment.waterBodyType,
    source: enrichment.source,
    ...enrichment.waterDetection,
    lakes: polygons.length,
    islands: polygons.reduce((sum, lake) => sum + lake.inner.length, 0),
    // FR8: where the route left its lake, so the course or the map can be fixed.
    ...(enrichment.lakes?.offWater && {
      offWater: enrichment.lakes.offWater.length,
      offWaterSamples: enrichment.lakes.offWater,
    }),
  };
};

/**
 * Whether the route is on its lake at `progress` (#493 Phase 3, D5 a): the
 * segment nearest that point is marked `onLake`.
 */
export const isOnLakeAtProgress = (
  segmentProfiles: RouteSegmentEnrichment[] | undefined,
  progress: number,
): boolean => {
  if (!segmentProfiles || segmentProfiles.length === 0) return false;
  const index = Math.round(Math.max(0, Math.min(1, progress)) * (segmentProfiles.length - 1));
  return segmentProfiles[index]!.onLake === true;
};

/**
 * Shore to shore at `progress`, in scene units: the two edges added up, so
 * anything that only needs the width agrees with what is drawn either side.
 * Floored so the blades stay over water (#271).
 */
export const getWaterWidthSceneUnitsForProgress = (
  segmentProfiles: RouteSegmentEnrichment[] | undefined,
  fallbackWidthMeters: number,
  progress: number,
) => {
  const { left, right } = getWaterEdgesSceneUnitsForProgress(segmentProfiles, fallbackWidthMeters, progress);
  return left + right;
};

const createSegmentProfilesFromFeatures = (
  route: WaterRoute,
  elements: OverpassElement[],
): RouteSegmentEnrichment[] => {
  const fallback = createFallbackRouteEnrichment(route);
  const waterFeatures = elements.filter(
    (element) => inferWaterBodyType(element.tags) !== 'unknown',
  );
  const landFeatures = elements.filter(
    (element) => mapOsmTagsToSceneryProfile(element.tags) !== 'fallback',
  );
  const totalDistance = routeTotalDistanceMeters(route.coordinates);
  const segmentCount = Math.max(1, Math.ceil(totalDistance / ROUTE_SEGMENT_LENGTH_METERS));
  const segmentProfiles: RouteSegmentEnrichment[] = [];

  let dominantWaterBodyType = fallback.waterBodyType;
  let dominantWidth = fallback.waterWidthMeters;
  if (waterFeatures.length > 0) {
    const tags = waterFeatures[0]!.tags ?? {};
    dominantWaterBodyType = inferWaterBodyType(tags);
    dominantWidth =
      parseWidthMeters(tags['width']) ?? getDefaultWaterWidthMeters(dominantWaterBodyType);
  }

  for (let index = 0; index < segmentCount; index++) {
    const startMeters = index * ROUTE_SEGMENT_LENGTH_METERS;
    const endMeters = Math.min(totalDistance, startMeters + ROUTE_SEGMENT_LENGTH_METERS);
    const midpoint = interpolateCoordinateAtDistance(
      route.coordinates,
      startMeters + (endMeters - startMeters) / 2,
    );
    const startCoord = interpolateCoordinateAtDistance(route.coordinates, startMeters);
    const endCoord = interpolateCoordinateAtDistance(route.coordinates, endMeters);
    const bearing = calculateBearing(
      startCoord.lat,
      startCoord.lng,
      endCoord.lat,
      endCoord.lng,
    );
    const nearestLandFeature = findNearestFeature(midpoint, landFeatures);
    const nearestWaterFeature = findNearestFeature(midpoint, waterFeatures);
    const sceneryProfile = nearestLandFeature
      ? mapOsmTagsToSceneryProfile(nearestLandFeature.tags)
      : fallback.segmentProfiles[Math.min(index, fallback.segmentProfiles.length - 1)]!
          .sceneryProfile;
    const profileConfig = SCENERY_PROFILE_CONFIG[sceneryProfile];
    const waterBodyType = nearestWaterFeature
      ? inferWaterBodyType(nearestWaterFeature.tags)
      : dominantWaterBodyType;
    const widthMeters = nearestWaterFeature
      ? parseWidthMeters(nearestWaterFeature.tags?.['width']) ??
        getDefaultWaterWidthMeters(waterBodyType)
      : dominantWidth;

    dominantWaterBodyType = waterBodyType === 'unknown' ? dominantWaterBodyType : waterBodyType;
    dominantWidth = widthMeters;

    const previousBearing =
      segmentProfiles[segmentProfiles.length - 1]?.bearing ?? bearing;
    const bearingDelta =
      index === 0 ? 0 : normalizeBearingDelta(previousBearing, bearing);

    segmentProfiles.push({
      index,
      startMeters,
      endMeters,
      sceneryProfile,
      waterWidthMeters: widthMeters,
      dragMultiplier: calculateBearingDragModifier(bearingDelta),
      bearing,
      bearingDelta,
      ...profileConfig,
    });
  }

  return segmentProfiles;
};

export { mapOsmTagsToSceneryProfile };

export interface EnrichRouteOptions {
  /**
   * #1574 — a guest's row: read the demo's or the course's pre-baked bundle
   * and never ask Overpass or Open-Meteo. No bundle for this line gives the
   * synthetic fallback; a bundle without elevations leaves relief out.
   */
  readonly bundleOnly?: boolean;
}

type DemoInputs = Awaited<ReturnType<typeof loadDemoRouteEnrichmentInputs>>;
type BundleInputs = (LandscapeBundleV1 & { chunksPending: number }) | null;
type RouteDetection = Awaited<ReturnType<RouteDetectionRunner>>;

interface ElevationResult {
  ok: boolean;
  values: number[];
}

/** The OSM answers an enrichment is built from, and how many bundle chunks are still to stream in. */
interface OsmInputs {
  readonly water: OverpassElement[];
  readonly scenery: { ok: boolean; list: OverpassElement[] };
  readonly chunksPending: number;
}

interface EnrichmentInputs {
  readonly route: WaterRoute;
  readonly elements: OverpassElement[];
  readonly osm: OsmInputs;
  readonly elevationResult: ElevationResult;
  readonly detection: RouteDetection;
  readonly fromBundle: boolean;
  readonly getFallback: () => RouteEnrichmentData;
}

/**
 * D3 b then a: what the route is detected on first, then the old
 * nearest-feature tags, then the fallback's guess.
 */
const resolveWaterBodyType = (
  route: WaterRoute,
  detected: RouteDetection['detected'],
  nearElements: OverpassElement[],
  getFallback: () => RouteEnrichmentData,
): WaterBodyType => {
  const waterFeatures = nearElements.filter((element) => inferWaterBodyType(element.tags) !== 'unknown');
  const nearestWaterFeature = findNearestFeature(route.coordinates[0]!, waterFeatures);
  const waterBodyType =
    detected.waterBodyType !== 'unknown'
      ? detected.waterBodyType
      : nearestWaterFeature
        ? inferWaterBodyType(nearestWaterFeature.tags)
        : getFallback().waterBodyType;
  return waterBodyType === 'unknown' ? getFallback().waterBodyType : waterBodyType;
};

/** A real enrichment from the OSM answers, the elevations and what detection made of them. */
const buildEnrichment = ({ route, elements, osm, elevationResult, detection, fromBundle, getFallback }: EnrichmentInputs): RouteEnrichmentData => {
  const elevations = elevationResult.values;
  const nearElements = elementsNearRoute(route.coordinates, elements);
  const { detected } = detection;
  const lakeIds = new Set(detection.lakes.map((lake) => lake.featureId));
  const segmentRanges = createSegmentProfilesFromFeatures(route, nearElements);
  const segmentProfiles = applyMeasuredShores(segmentRanges, detection.samples, lakeIds);
  const resolvedWaterBodyType = resolveWaterBodyType(route, detected, nearElements, getFallback);
  const waterWidthMeters = segmentProfiles[0]?.waterWidthMeters ?? getFallback().waterWidthMeters;

  const buildings = buildingsFromElements(nearElements);
  // #725 FR10 — the shoreline biomes every 25 m, from the land beside the measured shores.
  const halfWidthMeters = waterWidthMeters / 2;
  const shoreBiomes = shoreBiomesAlong(route.coordinates, elements, detection.samples, { routeId: route.id, halfWidthMeters });
  const groundWays = groundWaysAlong(route.coordinates, elements, { halfWidthMeters });
  const waterfronts = waterfrontsAlong(route.coordinates, elements, detection.samples, { halfWidthMeters });
  // #1146 FR3 — the towpath on each bank, for the walkers and cyclists.
  const towpaths = towpathsAlong(route.coordinates, elements);
  const rowingClubs = rowingClubsAlong(route.coordinates, elements);
  return {
    routeId: route.id,
    elevations,
    segmentProfiles,
    crossings: findCrossings(route.coordinates, nearElements),
    ...(buildings.length > 0 ? { buildings } : {}),
    shoreBiomes,
    waterfronts,
    ...(groundWays.length > 0 ? { groundWays } : {}),
    ...(hasTowpath(towpaths) ? { towpaths } : {}),
    ...(rowingClubs.length > 0 ? { rowingClubs } : {}),
    waterBodyType: resolvedWaterBodyType,
    waterWidthMeters,
    ...getWaterAppearance(resolvedWaterBodyType),
    waterDetection: { shares: detected.shares, ...detection.summary },
    ...lakeSurfaceFor(
      resolvedWaterBodyType,
      detection.lakes,
      route.coordinates,
      elevations,
      segmentProfiles,
      lakeLandSamples(segmentRanges, detection.samples, lakeIds),
    ),
    elevationSource: elevationResult.ok ? 'network' : 'unavailable',
    enrichmentSource: !elevationResult.ok ? 'osm-no-elevation' : fromBundle ? 'bundle' : 'osm',
    fetchedAt: Date.now(),
    source: fromBundle ? 'bundle' : 'network',
    ...(osm.chunksPending > 0 ? { bundleChunksPending: osm.chunksPending } : {}),
    ...(osm.scenery.ok ? {} : { sceneryUnavailable: true as const }),
  };
};

/**
 * #1181 FR3 — merge the independent elevation answer into the synthetic
 * fallback so a Charles-style row with Overpass down still gets its real
 * relief profile, even though the water shape and buildings are the
 * generic ones.
 */
const withElevations = (base: RouteEnrichmentData, elevationResult: ElevationResult): RouteEnrichmentData =>
  elevationResult.ok ? { ...base, elevations: elevationResult.values, elevationSource: 'network' as const } : base;


export class RouteEnrichmentService {
  private readonly fetchImpl: typeof fetch;
  private readonly storage: Storage | null;
  private readonly detect: RouteDetectionRunner;
  private readonly waterCache: OverpassWaterCache;
  private readonly bundles: LandscapeBundleSource | null;
  private readonly inflight = new Map<string, Promise<RouteEnrichmentData>>();

  constructor(
    // Forwarded through an arrow, as in rownativeService: a bare `fetch` stored
    // on the instance is called with the service as its receiver, which
    // browsers reject with "Illegal invocation" - and the catch below turned
    // that into fallback data on every route (#493 AC8).
    fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
    storage: Storage | null = defaultStorage(),
    // #493 D23 b: a worker where the browser has one, inline otherwise.
    detect: RouteDetectionRunner = createWorkerDetectionRunner(),
    // #752 FR3: the water answers shared with the waterway walk. Each
    // instance has its own unless it is handed the app's shared one.
    waterCache: OverpassWaterCache = new OverpassWaterCache(),
    // #1181 — the catalogue course's pre-baked bundle, read before Overpass.
    // Off unless handed one, so tests and the bake script stay live-only.
    bundles: LandscapeBundleSource | null = null,
  ) {
    this.fetchImpl = fetchImpl;
    this.storage = storage;
    this.detect = detect;
    this.waterCache = waterCache;
    this.bundles = bundles;
    this.pruneOldCacheVersions();
  }

  /** Drops entries cached under an earlier key version (#493 D9 b). */
  private pruneOldCacheVersions() {
    try {
      if (!this.storage) return;
      for (let index = this.storage.length - 1; index >= 0; index -= 1) {
        const key = this.storage.key(index);
        if (key?.startsWith(ROUTE_ENRICHMENT_CACHE_ROOT) && !key.startsWith(ROUTE_ENRICHMENT_CACHE_PREFIX)) {
          this.storage.removeItem(key);
        }
      }
    } catch {
      // Storage that refuses to be listed keeps its old entries; they are never read.
    }
  }

  readCached(routeId: string) {
    return loadCachedRouteEnrichment(routeId, this.storage);
  }

  clearCache(routeId: string) {
    this.storage?.removeItem(getRouteEnrichmentCacheKey(routeId));
  }

  clearAllCache() {
    if (!this.storage) return;

    for (let index = this.storage.length - 1; index >= 0; index -= 1) {
      const key = this.storage.key(index);
      if (key?.startsWith(ROUTE_ENRICHMENT_CACHE_PREFIX)) {
        this.storage.removeItem(key);
      }
    }
  }

  private async fetchElevations(coordinates: Coordinate[]) {
    const batches = splitCoordinatesIntoElevationBatches(coordinates);
    const elevations: Array<number | null> = [];

    for (const [index, batch] of batches.entries()) {
      debugLog(
        `[route-enrichment] elevation batch ${index + 1}/${batches.length} (${batch.length} points)`,
      );

      const latitude = batch.map((coordinate) => coordinate.lat).join(',');
      const longitude = batch.map((coordinate) => coordinate.lng).join(',');
      const response = await this.fetchImpl(
        `${ELEVATION_API_URL}?latitude=${latitude}&longitude=${longitude}`,
      );
      if (!response.ok) {
        throw new Error(`Elevation request failed with HTTP ${response.status}`);
      }
      const payload = (await response.json()) as ElevationResponse;
      elevations.push(...(payload.elevation ?? []));
    }

    debugLog(
      `[route-enrichment] received ${elevations.length} elevation points`,
    );

    if (elevations.length !== coordinates.length) {
      debugLog(
        `[route-enrichment] elevation payload mismatch: got ${elevations.length} for ${coordinates.length} coordinates`,
      );
    }

    return normalizeElevations(elevations, coordinates.length);
  }

  /**
   * #741 FR4 — one Overpass query, on one endpoint and then, once each, on
   * the others. #1327 FR4: the first try round-robins from one query to the
   * next, and a server that just failed is asked last. Each try is cut off after `timeoutMs` whether or not the
   * fetch honours the abort.
   */
  private readonly overpassRotation: OverpassRotation = createOverpassRotation();

  private async postOverpass(query: string, timeoutMs: number): Promise<OverpassElement[]> {
    let lastError: unknown = null;
    for (const url of this.overpassRotation.next(query)) {
      try {
        const elements = await this.postOverpassOnce(url, query, timeoutMs);
        // #1327 FR4 — a regional mirror's empty answer may only mean "not my region".
        if (elements.length === 0 && !this.overpassRotation.trustsEmpty(url)) {
          throw new Error('empty answer from a regional mirror');
        }
        this.overpassRotation.report(url, true);
        return elements;
      } catch (error) {
        lastError = error;
        this.overpassRotation.report(url, false);
        debugLog(`[route-enrichment] Overpass ${url} failed: ${String(error)}`);
      }
    }
    throw lastError;
  }

  private async postOverpassOnce(url: string, query: string, timeoutMs: number) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller?.abort();
        reject(new Error(`Overpass request timed out after ${timeoutMs} ms`));
      }, timeoutMs);
    });
    try {
      const response = await Promise.race([
        this.fetchImpl(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          },
          body: `data=${encodeURIComponent(query)}`,
          ...(controller ? { signal: controller.signal } : {}),
        }),
        timeout,
      ]);
      if (!response.ok) {
        throw new Error(`Overpass request failed with HTTP ${response.status}`);
      }
      // #1233 FR1 — a 200 carrying a "runtime error" remark, or a body that
      // is not Overpass JSON, throws here: `postOverpass` then tries the
      // mirror, and a failure is never cached as "no water" or "no buildings".
      return await Promise.race([readOverpassElements(response), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * #752 FR3 — the water around `coordinates`: from the shared cache when the
   * waterway walk already fetched a box holding the shore margin, else one
   * query whose answer is kept there for it. Elements fetched for a wider box
   * are trimmed to this one, so detection sees what its own query would.
   */
  private async waterElements(coordinates: Coordinate[]): Promise<OverpassElement[]> {
    const wide = buildBoundingBox(coordinates, SHORE_QUERY_MARGIN_METERS);
    const cached = this.waterCache.covering(wide) as OverpassElement[] | null;
    if (cached) {
      return cached.filter((element) => {
        const bounds = getElementBounds(element);
        return bounds !== null && boundsOverlap(bounds, wide);
      });
    }
    const elements = await this.postOverpass(buildOverpassWaterQuery(coordinates), OVERPASS_WATER_TIMEOUT_MS);
    // #1297 — every rowing course has some water around it. An answer with
    // none is a failure, so the row screen says so and offers Retry, and
    // nothing is kept to leave the route bare on the next visit.
    if (elements.length === 0) throw new Error('Overpass found no water around the route');
    this.waterCache.store(wide, elements);
    return elements;
  }

  /**
   * `onPhase` (#741 FR5) hears which Overpass query is running, so the Row
   * screen can say "Reading the water…" then "Dressing the banks…". It is
   * not called for a cached answer, nor for a caller joining a request
   * already in flight.
   */
  async enrichRoute(
    route: WaterRoute,
    onPhase?: (phase: EnrichmentPhase) => void,
    options: EnrichRouteOptions = {},
  ): Promise<RouteEnrichmentData> {
    const bundleOnly = options.bundleOnly === true;
    const cached = this.readCached(route.id);
    if (cached.data && !cached.stale) {
      return cached.data;
    }

    // #1181 — keyed by the line too: a course whose gate chain is replaced
    // by its traced line mid-request must not be handed the old line's answer.
    const inflightKey = `${route.id}|${coordinatesKey(route.coordinates)}${bundleOnly ? '|bundle-only' : ''}`;
    const inflightRequest = this.inflight.get(inflightKey);
    if (inflightRequest) {
      return inflightRequest;
    }

    if (route.coordinates.length === 0) {
      return createFallbackRouteEnrichment(route);
    }

    // Real-but-expired data beats the synthetic fallback: without it, a
    // failed refresh on a flaky connection downgrades the scenery the user is
    // already looking at to the generic tag-derived profile.
    const request = this.runEnrichment(route, cached.data, bundleOnly, onPhase).finally(() => {
      this.inflight.delete(inflightKey);
    });
    this.inflight.set(inflightKey, request);
    return request;
  }

  /**
   * Two independent upstreams, settled independently. Elevation only
   * drives bank relief; Overpass carries the water shape, shore widths,
   * land use, buildings and crossings. The public OpenTopoData endpoint
   * sends no CORS headers, so in a browser the elevation call rejects on
   * every route, and a single `Promise.all` used to let that rejection
   * discard a perfectly good Overpass answer (every imported course then
   * rendered as the same fallback canal). An Overpass failure still falls
   * through to the catch: without it there is nothing real to draw.
   *
   * #1181 FR3 — the elevation request starts before the try so a
   * water-query failure does not throw its answer away. When Overpass falls
   * over on both instances but Open-Meteo succeeds, the fallback enrichment
   * carries the real elevations, so the horizon still shows the route's
   * real relief rather than a flat profile.
   */
  private async runEnrichment(
    route: WaterRoute,
    staleCachedData: RouteEnrichmentData | null | undefined,
    bundleOnly: boolean,
    onPhase: ((phase: EnrichmentPhase) => void) | undefined,
  ): Promise<RouteEnrichmentData> {
    let fallback: RouteEnrichmentData | null = null;
    const getFallback = () => {
      fallback ??= createFallbackRouteEnrichment(route);
      return fallback;
    };
    // #1203 — the demo's elevations come from its bundle. When the bundle
    // is missing the demo falls back without touching the network.
    const isDemo = route.id === DEMO_ROUTE_ID;
    const demoInputs = isDemo ? await loadDemoRouteEnrichmentInputs(route.coordinates) : null;
    if (isDemo && !demoInputs) return getFallback();
    // #1181 FR1/FR2 — a catalogue course reads its pre-baked bundle first.
    // Only a bundle baked from this exact line is used; anything else
    // (missing, stale, another line) goes live as before.
    const bundleInputs = isDemo ? null : await this.bundleInputsFor(route);
    // #1574 — a guest's course is drawn from its bundle or not at all.
    if (bundleOnly && !isDemo && !bundleInputs) return getFallback();
    const elevationRequest = this.elevationRequestFor(route, demoInputs, bundleInputs, bundleOnly);
    try {
      const osm = await this.osmInputsFor(route, demoInputs, bundleInputs, onPhase);
      const elevationResult = await elevationRequest;
      const elements = mergeOverpassElements(osm.water, osm.scenery.list);
      const detection = await this.detect({
        coordinates: route.coordinates,
        elements,
        coastlineBounds: buildBoundingBox(route.coordinates, SHORE_QUERY_MARGIN_METERS),
      });
      const enrichment = buildEnrichment({ route, elements, osm, elevationResult, detection, fromBundle: bundleInputs !== null, getFallback });
      if (osm.scenery.ok && osm.chunksPending === 0) {
        const storage = this.storage;
        scheduleCacheWrite(() => saveCachedRouteEnrichment(route.id, enrichment, storage, route.coordinates));
      }
      return enrichment;
    } catch {
      if (staleCachedData) return staleCachedData;
      return withElevations(getFallback(), await elevationRequest);
    }
  }

  /** The route's elevations: from the demo or course bundle when it has them, else Open-Meteo (never rejects). */
  private elevationRequestFor(
    route: WaterRoute,
    demoInputs: DemoInputs,
    bundleInputs: BundleInputs,
    bundleOnly: boolean,
  ): Promise<ElevationResult> {
    const count = route.coordinates.length;
    const bundled = bundleInputs && bundleInputs.elevation.length === count ? bundleInputs.elevation : null;
    const known = demoInputs?.elevation ?? bundled;
    if (known) return Promise.resolve({ ok: true, values: normalizeElevations(known, count) });
    if (bundleOnly) return Promise.resolve({ ok: false, values: normalizeElevations([], count) });
    return this.fetchElevations(route.coordinates).then(
      (values) => ({ ok: true, values }),
      () => ({ ok: false, values: normalizeElevations([], count) }),
    );
  }

  /**
   * The OSM water and scenery answers. #1203 — the bundled demo route reads
   * them from same-origin JSON baked by `.github/workflows/osm-fixtures.yml`,
   * so a guest never reaches Overpass for it; a catalogue course reads its
   * bundle (#1181).
   *
   * #741 FR4 — otherwise two Overpass queries, one at a time as its usage
   * policy asks: the water first (small, and without it there is nothing
   * real to draw, so its failure still falls back), then the buildings and
   * land use. A scenery failure keeps the real water, and is not cached so
   * the next selection asks again.
   */
  private async osmInputsFor(
    route: WaterRoute,
    demoInputs: DemoInputs,
    bundleInputs: BundleInputs,
    onPhase: ((phase: EnrichmentPhase) => void) | undefined,
  ): Promise<OsmInputs> {
    if (demoInputs) return { water: demoInputs.water, scenery: { ok: true, list: demoInputs.scenery }, chunksPending: 0 };
    if (bundleInputs) {
      return { water: bundleInputs.water, scenery: { ok: true, list: bundleInputs.scenery }, chunksPending: bundleInputs.chunksPending };
    }
    onPhase?.('water');
    const water = await this.waterElements(route.coordinates);
    onPhase?.('scenery');
    const scenery = await this.postOverpass(buildOverpassSceneryQuery(route.coordinates), OVERPASS_SCENERY_TIMEOUT_MS).then(
      (list): OsmInputs['scenery'] => ({ ok: true, list }),
      (): OsmInputs['scenery'] => ({ ok: false, list: [] }),
    );
    return { water, scenery, chunksPending: 0 };
  }

  /** #1181 — the bundle's water, scenery and elevations when it was baked from this route's line. */
  private async bundleInputsFor(
    route: WaterRoute,
  ): Promise<(LandscapeBundleV1 & { chunksPending: number }) | null> {
    const bundles = this.bundles;
    if (!bundles || route.source !== 'rownative' || !route.externalId) return null;
    try {
      const { bundle } = await bundles.load(route.externalId);
      if (!bundle || bundle.coordinatesKey !== coordinatesKey(route.coordinates)) return null;
      if (!bundle.chunks?.length) return { ...bundle, chunksPending: 0 };
      // A course over 20 km: its scenery is in 5 km chunks. Draw with what
      // is in (at least the first stretch, asked for now); the caller asks
      // again once the rest has streamed in.
      const ready = bundles.readyChunks?.(bundle) ?? bundle.chunks.map(() => null);
      if (!ready[0]) ready[0] = (await bundles.loadChunk?.(bundle, 0)) ?? null;
      const scenery = ready.flatMap((chunk) => chunk?.scenery ?? []);
      return { ...bundle, scenery, chunksPending: ready.filter((chunk) => !chunk).length };
    } catch {
      return null;
    }
  }
}

export const routeEnrichmentService = new RouteEnrichmentService(
  undefined,
  undefined,
  undefined,
  overpassWaterCache,
  landscapeBundleLoader,
);
