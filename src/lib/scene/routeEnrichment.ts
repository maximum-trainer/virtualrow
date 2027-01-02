/**
 * What route enrichment knows about a course (#712, #741, #1194): per-segment
 * scenery, water, crossings, buildings and bank strips. Pure data shapes plus
 * the one rule that reads them, shared by the enrichment adapter that fills
 * them and the engine that draws from them (#1764 FR1.2: moved out of
 * `adapters/routeEnrichmentService`, which re-exports them).
 */
import type { Coordinate, SceneryProfile } from '../types/index';
import type { WaterBodyType } from '../types/water';
import type { Crossing } from '../utils/bridgeCrossings';
import type { LakePolygon } from '../utils/lakePolygons';
import type { RouteWaterClass } from '../utils/waterClassification';
import type { ShoreBiomeStrip } from '../utils/shoreBiomes';
import type { WaterfrontStrip } from '../utils/waterfronts';
import type { GroundWay } from '../utils/groundWays';
import type { TowpathStrip } from '../utils/towpaths';
import type { RowingClub } from '../utils/rowingClubs';

/** Route enrichment samples the course in segments this long, metres. */
export const ROUTE_SEGMENT_LENGTH_METERS = 50;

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
