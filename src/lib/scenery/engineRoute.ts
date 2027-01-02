/**
 * The engine-facing shape of a planned route's scenery: kit instances grouped
 * by model, and the summaries each layer reports (#890, #1181). Moved out of
 * `ui/sceneryRoute` (#1764 FR1.2), which builds it and re-exports these types.
 */
import type { SceneryProfile } from '../types/index';
import type { WaterDetectionSummary } from '../renderer/engine/waterDetectionSummary';
import type { PoolInput } from '../renderer/plan/instancePools';
import type { SceneryModelId } from '../scene/sceneryAssets';
import type { ShoreBiome } from './biomeMap';
import type { BuiltFormPlan } from './builtFormPlan';
import type { FloorSide } from './densityFloor';
import type { GroundPatch } from './groundPatches';
import type { ReliefPlan } from './horizonRelief';
import type { LandCoverMask } from './landCoverMask';
import type { LandCoverSummary } from './landscapeScenery';
import type { StreetStyle } from './streetStyles';
import type { Terrain } from './terrain';
import type { StandsOn } from './terrainStanding';
import type { StretchCourse, StretchRun } from './seenStretches';
import type { TreeClimate } from './treeClimate';
import type { RowingClub } from '../utils/rowingClubs';
import type { TowpathSample } from '../utils/towpaths';

/** The left and right bank offsets from the route centreline. */
export interface WaterEdges {
  left: number;
  right: number;
}

/** One GLB-asset instance in world space, ready for `sceneryMeshPass.setInstances`. */
export interface SceneryInstance {
  position: [number, number, number];
  rotationY: number;
  /** Uniform scale. Overridden per-axis by `scaleXZ`/`scaleY` when either is set. */
  scale: number;
  /**
   * #890 FR3 — non-uniform XZ scale, applied on top of `rotationY` so the
   * kit's authored footprint stretches to a real building's half-width
   * and half-depth without rotating it twice. Omitted keeps `scale`.
   */
  scaleXZ?: [number, number];
  /**
   * #890 FR3 — vertical scale, applied independently of `scale`/`scaleXZ`.
   * Used to clamp a building's authored height to the size band's range.
   */
  scaleY?: number;
  /**
   * #1184 FR3 — tilt about the model's own X axis after `rotationY`, so a
   * waterline tree whose +Z faces the water leans out over it.
   */
  leanRad?: number;
  /** `terrain-cliffs` — how a rock face climbs along its own x, metres a metre. */
  climb?: number;
  /** #1194 FR3 — rgb multiplier and strength from OSM `building:colour` (d-osm kit). */
  osmTint?: [number, number, number, number];
  /** #1194 FR5 — a kit building's facade/roof atlas tiles (`packKitMaterial`). */
  materialCode?: number;
  /** `regional-buildings` — packed [roof, wall] colour multipliers (`regionalBuildings.ts`). */
  regionPaint?: [number, number];
  /** `terrain-heightmap` — it stands on a building, not the ground: the building's centre and reach, and metres over its foot. */
  standsOn?: StandsOn;
  /** `seen-stretches` — a building's: the stretches of the course it is seen from; drawn everywhere without. */
  seen?: readonly StretchRun[];
}

/** All GLB instances for one `SceneryModelId`, so the engine knows what to load. */
export interface SceneryGlbGroup {
  id: SceneryModelId;
  instances: SceneryInstance[];
}

/** The engine-facing route shape (structural match for `SceneryRoute`). */
export interface EngineRoute {
  /** Foliage instance pools, one per (species, chunk). */
  pools: PoolInput[];
  /**
   * #890 FR3 — reserved: no longer surfaced. Every building ships through
   * `sceneryGlbs` as a `d-osm-*` kit entry. Kept as `never` so a caller
   * trying to read it fails at type-check rather than silently.
   */
  buildings?: never;
  /** GLB scenery (bank-edge, scatter, buildings, trees, landform, backdrop,
   * course furniture, bridges, landmarks) — one group per model id. */
  sceneryGlbs?: SceneryGlbGroup[];
  /** `seen-stretches` — how the stretches of the instances' `seen` lie on the course; absent when none has any. */
  seenStretches?: StretchCourse;
  /** #764 FR1 — the map's land-cover class mask for the ground; omitted without land-cover data (FR9). */
  landCover?: LandCoverMask;
  /** #764 FR10 — what the land cover put in the scene. */
  landCoverSummary?: LandCoverSummary;
  /** #763 FR9 — what the real terrain put on the horizon. */
  reliefSummary?: ReliefPlan['summary'];
  /**
   * #1181 FR6 — how far the real land around the route rises, metres
   * (`realReliefMeters`), or null without data. The `flat-horizon` flag
   * reads it (`scenery/flatHorizon.ts`).
   */
  horizonReliefM?: number | null;
  /** `regional-hedgerows` — the route's tree climate, for the trees the engine plants itself. */
  treeClimate?: TreeClimate;
  /**
   * #725 VP-07 FR4 — whether the backdrop ring's ridges (`RING_RIDGE_ID`)
   * are invented: true without real terrain, when any `f46` on the route is
   * the ring's and not a hill the elevation data put there.
   */
  ringRidgesInvented?: boolean;
  /** `terrain-heightmap` — the land beyond the banks; omitted without the flag or complete elevation data. */
  terrain?: Terrain;
  /** #765 FR10 — what the map's built form put in the scene. */
  builtSummary?: BuiltFormPlan['summary'] & { source: 'network' | 'cache' | 'bundle' | 'unavailable' };
  /** #885 FR6 — the tier budget each real-map layer was planned to. */
  layerBudgets?: {
    treelines: number;
    woodlandTrees: number;
    woodlandBlocks: number;
    reliefPer4Km: number;
    skylines: number;
    landmarks: number;
    buildingsPerKm: number;
    maskBytes: number;
  };
  /** #449 AC9 — the rownative course id the tier-r placement registry is keyed by; absent for other routes. */
  courseId?: string;
  /** The route's first coordinate: the scene origin of `curvePoints`, for venue anchors. */
  courseOrigin?: { lat: number; lng: number };
  /** #886 FR5, FR6 — how the landforms and kit trees sit against the hills; absent without elevation data. */
  groundingSummary?: {
    landforms: number;
    minLandformClearanceM: number | null;
    trees: number;
    treesInsideLandforms: number;
  };
  /** World-space boat/ghost curve; omitted when the route has too few points. */
  curvePoints?: [number, number, number][];
  /** Real route length in metres, matching the shell's finish detection. */
  totalDistanceMeters?: number;
  /** True when the GPS polyline closes back on itself (≥4 coords, ≤5 m apart). */
  isClosedLoop?: boolean;
  /**
   * Per-progress shore widths in scene units. Called at engine attach time
   * (not per frame), so it's safe to keep the closure alive for the life of
   * the row screen. Omitted when the route has no enrichment — the engine
   * then applies its symmetric fallback.
   */
  waterEdgesForProgress?: (progress: number) => WaterEdges;
  /** #755 FR4 — a coastal course: land on this side only, sea on the other. */
  landSide?: 'left' | 'right';
  /** #741 — the route's water detection, published as `__ROWER3D_WATER_DETECTION`. */
  waterDetectionSummary?: WaterDetectionSummary;
  /**
   * #1134 FR3, FR4 — the resolved water type (for the engine's per-type
   * body tint and still-water foam gate). Omitted on routes whose type
   * resolves to `unknown`, so river defaults still stand.
   */
  waterType?: import('../types/water').WaterBodyType;
  /**
   * Dominant biome profile along the route — the first profile the enrichment
   * mentions, or 'fallback' when there is none. The bank pass uses it to pick
   * the baked density tile for its grass modulation (#496). One profile per
   * route for now; the per-segment pre-#542 approach is a follow-up.
   */
  dominantProfile?: SceneryProfile;
  /** #725 FR5 — each bank's scenery profile along the route, for the bank's ground cover. */
  profileForProgress?: (progress: number, side: 'left' | 'right') => SceneryProfile;
  /**
   * #725 FR8 — trees and bank objects on each bank per 100 m window once the
   * density floor is met (diagnostics: tests and the debug panel read it).
   */
  densityFloor?: { left: FloorSide; right: FloorSide };
  /** #725 FR10 — each bank's shoreline biome along the route, for the water-edge band. */
  shoreForProgress?: (progress: number, side: 'left' | 'right') => ShoreBiome;
  /** `house-grounds`, `mapped-ways`, `field-trails` — what is laid and worn on the ground. */
  groundPatches?: readonly GroundPatch[];
  /** `regional-streets` — the colours and lines the ground patches are drawn in. */
  streetStyle?: StreetStyle;
  /** #1146 FR7 — the named rowing clubs beside the route (OSM). */
  rowingClubs?: readonly RowingClub[];
  /** #1146 FR3 — the towpath on each bank at a progress (0..1), or null. */
  towpathForProgress?: (progress: number, side: 'left' | 'right') => TowpathSample | null;
  /** #745 FR1 — land relief (scene units) along the route, from the enrichment's elevations. */
  reliefForProgress?: (progress: number) => number;
  /**
   * Lake / open-water polygons projected into scene XZ (#493 Phase 3b). Each
   * polygon's outer ring and any islands are already in metres relative to
   * the route's local origin, so the renderer only has to tessellate +
   * disc-clip. Omitted when the route has no polygon water (a river) or when
   * the polygon-water flag is off.
   */
  lakePolygons?: Array<{ outer: { x: number; z: number }[]; holes: { x: number; z: number }[][] }>;
  /** #753 FR1 — a turn buoy at each stake, in scene XZ against the route's origin. */
  turnBuoys?: Array<{ x: number; z: number }>;
  /**
   * #685 wire-up — OSM bridge crossings along the route, consumed by the
   * synthetic placement generator (#691). Already computed by the
   * enrichment service via `findCrossings`; omitted when the route has
   * no enrichment, or no bridges above the water.
   */
  crossings?: readonly { readonly progress: number; readonly kind: string }[];
}
