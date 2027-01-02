/**
 * #762 VP-34 — the shape of a route's landscape: terrain heights, land cover
 * and built form in scene XZ. Pure data types, shared by the landscape adapter
 * that fetches them and the scenery planners that place kit models from them
 * (#1764 FR1.2: moved out of `adapters/landscapeService`, which re-exports them).
 */
import type { Coordinate } from './index';

/** #1181 — `bundle`: from the course's pre-baked landscape bundle. */
export type LandscapeSource = 'network' | 'cache' | 'bundle' | 'unavailable';

export interface LandscapeLayer<T> {
  source: LandscapeSource;
  /** Time spent on this layer, ms (0 from the cache). */
  ms: number;
  /** Grid points with a height, features, or footprints + places + landmarks. */
  count: number;
  data: T | null;
}

/**
 * FR3 — heights in metres above the water at the nearest course point, on a
 * regular grid in scene XZ (the frame `routeCurvePoints` uses). Point
 * (col, row) is at `x = originX + col * stepX`, `z = originZ + row * stepZ`;
 * rows run south to north, so `stepZ` is negative. NaN outside the 2 km
 * buffer, and where a partly fetched grid has no answer yet.
 */
export interface ElevationGrid {
  originX: number;
  originZ: number;
  stepX: number;
  stepZ: number;
  spacingM: number;
  cols: number;
  rows: number;
  heights: Float32Array;
  /** False while some points inside the buffer are still unfetched (FR3d). */
  complete: boolean;
  /** `terrain-heightmap` — a finer grid of the same heights near the course. */
  near?: ElevationGrid | undefined;
  /** `terrain-heightmap` — a coarser grid of the same heights reaching further out, on a high-relief course. */
  outer?: ElevationGrid | undefined;
}

export type LandCoverKind =
  | 'wood'
  | 'forest'
  | 'tree_row'
  | 'hedge'
  | 'farmland'
  | 'meadow'
  | 'orchard'
  | 'vineyard'
  | 'residential'
  | 'industrial'
  | 'commercial'
  | 'retail'
  | 'scrub'
  | 'heath'
  | 'wetland'
  | 'bare_rock'
  | 'beach'
  | 'sand'
  | 'coastline'
  /** `terrain-cliffs` — low ground on the line's right. */
  | 'cliff'
  /** Mown grass under scattered trees: `leisure=park|garden`. */
  | 'park'
  /** `landuse=cemetery`, `amenity=grave_yard`. */
  | 'cemetery';

/** Scene XZ, metres. */
export type ScenePoint = [x: number, z: number];

export interface LandCoverFeature {
  kind: LandCoverKind;
  /** A polygon's ring is closed (first point repeated last). */
  shape: 'polygon' | 'line';
  points: ScenePoint[];
  /** OSM `leaf_type` on a wood (#764 FR5): which kit trees stand in it. */
  leafType?: LeafType | undefined;
  /** A cliff's mapped `height`, metres. */
  heightM?: number | undefined;
}

export type LeafType = 'broadleaved' | 'needleleaved' | 'mixed';

export interface BuiltFootprint {
  kind: string;
  heightM?: number;
  /** `bundle-tag-kinds` — the OSM roof shape, colour and material, for the kit pick and its tint. */
  roofShape?: string;
  colour?: string;
  material?: string;
  points: ScenePoint[];
}

export type PlaceKind = 'city' | 'town' | 'village' | 'hamlet';

export interface Place {
  kind: PlaceKind;
  name?: string;
  population?: number;
  x: number;
  z: number;
}

export type LandmarkKind =
  | 'tower'
  | 'chimney'
  | 'mast'
  | 'lighthouse'
  | 'water_tower'
  | 'church'
  | 'cathedral'
  | 'power_tower'
  | 'wind_turbine'
  | 'tall';

export interface Landmark {
  kind: LandmarkKind;
  name?: string;
  heightM?: number;
  x: number;
  z: number;
}

export interface BuiltForm {
  footprints: BuiltFootprint[];
  places: Place[];
  landmarks: Landmark[];
}

export interface Landscape {
  /** The route's first coordinate: scene XZ (0, 0). */
  origin: Coordinate | null;
  /** The cache key: a hash of the simplified course. */
  key: string;
  elevation: LandscapeLayer<ElevationGrid>;
  landCover: LandscapeLayer<LandCoverFeature[]>;
  built: LandscapeLayer<BuiltForm>;
  /** `terrain-heightmap` — the course's own terrain file (GLO-30, `terrainGrid.ts`), used instead of `elevation`. */
  terrain?: ElevationGrid | undefined;
  /** `terrain-cliffs` — that file's cliffs, used instead of the land cover's. */
  cliffs?: LandCoverFeature[] | undefined;
}
