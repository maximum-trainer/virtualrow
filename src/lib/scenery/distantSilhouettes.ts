/**
 * #725 FR9 — distant silhouettes: hills, wooded ridges, bluffs, skylines and
 * islets standing kilometres off the course, so the horizon reads as land
 * receding into the haze rather than a hard edge.
 *
 * Two rows of kit models (no runtime geometry, #623):
 *  - the far row (#957 FR1/FR2): nine authored mountain silhouettes
 *    (`MOUNTAIN_CATALOGUE`, `m-01`…`m-09` from `tier-m`) per route at about
 *    4 km, on `medium` and up, drawn now that the camera reaches 5 km
 *    (`CAMERA_FAR_M`);
 *  - the middle row (D c): nine kit hills at about 2 km, scaled to half the
 *    far row, drawn from the route's biome.
 *
 * Which models: the route's own silhouettes from `route-placements.json`
 * (#449) where it lists any (`lateralOffsetMeters` of a kilometre or more),
 * else the mountain kit (far row) and the biome-keyed hills catalogue (mid
 * row). Positions come from a hash of the route id, so a route looks the
 * same on every ride.
 *
 * Each placement's id carries an `@far` / `@mid` suffix: the same GLB, drawn
 * with no draw-distance limit, no shadow, and as a silhouette in the sky's
 * colour (`SILHOUETTE_STRENGTH`) instead of the haze that would hide it.
 *
 * #957 FR2 — the sky-shader `horizonRidge()` is gone now that the mountain
 * kit is resident; the authored `m-*` meshes are the only backdrop past the
 * mid row.
 */
import type { SceneryProfile } from '../adapters/routeEnrichmentService';
import type { RouteCurve } from '../renderer/math/curve';
import { vec3 } from '../renderer/math/vec3';
import { floorHash } from './densityFloor';
import type { PerformanceMode } from './sceneryPlacement';

export const SILHOUETTES_PER_ROW = 9;
export const FAR_ROW_M = 4000;
export const MID_ROW_M = 2000;
/** How the scale of a kit backdrop model grows to read at each row. */
export const FAR_ROW_SCALE = 4;
export const MID_ROW_SCALE = 2;
/**
 * The mountain kit is modelled life size (150 to 720 m high, up to 1.9 km
 * long), so on the far row it is drawn as it stands. At the far-row scale a
 * 640 m peak stood 2.5 km over the course and ran through the camera's far
 * plane.
 */
export const MOUNTAIN_ROW_SCALE = 1;
/** How dark against the sky each row's silhouette is (0 invisible .. 1 strongest). */
export const SILHOUETTE_STRENGTH: Record<SilhouetteRow, number> = { far: 0.32, mid: 0.5 };

export type SilhouetteRow = 'far' | 'mid';

/** The id suffix that marks a row; strip it with {@link silhouetteBaseId} for the GLB. */
export const SILHOUETTE_SUFFIX: Record<SilhouetteRow, string> = { far: '@far', mid: '@mid' };

export const silhouetteRowOf = (id: string): SilhouetteRow | null =>
  id.endsWith(SILHOUETTE_SUFFIX.far) ? 'far' : id.endsWith(SILHOUETTE_SUFFIX.mid) ? 'mid' : null;

/** The kit model a (possibly suffixed) id draws. */
export const silhouetteBaseId = (id: string): string => id.replace(/@(far|mid)$/, '');

/** Kit backdrop models per biome family — mid row only (#957 FR2). */
export const SILHOUETTE_CATALOGUE: Readonly<Record<'wooded' | 'open' | 'built' | 'coast', readonly string[]>> = {
  wooded: ['f11-hillside-wooded', 'f45-treeline-strip', 'f46-hill-ridge-far'],
  open: ['f10-ridge-rolling-meadow', 'f46-hill-ridge-far', 'f12-bluff-steep'],
  built: ['f47-skyline-strip', 'f46-hill-ridge-far', 'f10-ridge-rolling-meadow'],
  coast: ['g12-islet-sandy-scrub', 'f12-bluff-steep', 'f46-hill-ridge-far'],
};

/**
 * #957 FR1 / FR2 — the mountain kit (`m-01`…`m-09`, `tier-m/`). The far row
 * draws from this instead of the hills catalogue, and the sky-shader ridge
 * (`horizonRidge()`) is deleted now that the kit is resident.
 */
export const MOUNTAIN_CATALOGUE: readonly string[] = [
  'm-01',
  'm-02',
  'm-03',
  'm-04',
  'm-05',
  'm-06',
  'm-07',
  'm-08',
  'm-09',
];

/**
 * #1181 FR6 — the authored mountains stand only where the real land rises
 * at least this far (metres). Anywhere else, and wherever there is no
 * relief data at all, the far row is low rolling hills.
 */
export const MOUNTAIN_RELIEF_MIN_M = 300;

/** #1181 FR6 — the far row without real relief: low rolling hills, never `m-*`. */
export const FALLBACK_FAR_ROW_MODELS: readonly string[] = ['f10-ridge-rolling-meadow', 'f46-hill-ridge-far'];

/**
 * #1181 FR6 — the real relief around a route, metres: the highest ground in
 * the landscape's elevation grid (already measured above the water) or the
 * rise along the route's own elevation profile, whichever is greater. Null
 * when there is neither, so the caller cannot mistake "no data" for "flat".
 */
export const realReliefMeters = (args: {
  /** Grid heights above the water (#762), or null without elevation data. */
  gridHeights?: ArrayLike<number> | null;
  /** The route's elevation profile (#745), or null when it is not real. */
  routeElevations?: readonly number[] | null;
}): number | null => {
  let relief: number | null = null;
  const heights = args.gridHeights;
  if (heights) {
    for (let i = 0; i < heights.length; i += 1) {
      const h = heights[i];
      if (h !== undefined && Number.isFinite(h)) relief = Math.max(relief ?? 0, h);
    }
  }
  const profile = (args.routeElevations ?? []).filter((v) => Number.isFinite(v));
  if (profile.length > 1) relief = Math.max(relief ?? 0, Math.max(...profile) - Math.min(...profile));
  return relief;
};

export const silhouetteFamilyFor = (profile: SceneryProfile): keyof typeof SILHOUETTE_CATALOGUE => {
  if (['forest', 'woodland', 'forest-medium', 'forest-high', 'orchard'].includes(profile)) return 'wooded';
  if (['residential', 'commercial', 'village', 'town', 'small-city'].includes(profile)) return 'built';
  if (['beach', 'wetland'].includes(profile)) return 'coast';
  return 'open';
};

export interface SilhouettePlacement {
  id: string;
  position: [number, number, number];
  rotationY: number;
  scale: number;
  progress: number;
}

/** Rows a tier draws: both on `medium` and up (#725 FR9); basic and low keep the sky's ridge line alone. */
export const silhouetteRowsFor = (mode: PerformanceMode): SilhouetteRow[] =>
  mode === 'basic' || mode === 'low' ? [] : ['mid', 'far'];

/**
 * The silhouettes for a route: {@link SILHOUETTES_PER_ROW} per row, spread
 * along it on alternating sides at the row's distance from the course.
 * `routeModels` are the route's own (#449) silhouettes, used first.
 */
export const planDistantSilhouettes = (args: {
  routeId: string;
  curve: RouteCurve;
  mode: PerformanceMode;
  dominantProfile: SceneryProfile;
  routeModels?: readonly string[];
  /** A side with no land (the sea side of a coast) takes no silhouettes. */
  landSide?: 'left' | 'right' | null;
  /** Base asset scale of a kit model (`ASSET_SCALE`). */
  assetScale: number;
  /**
   * #1181 FR6 — the real relief around the route ({@link realReliefMeters}).
   * Below {@link MOUNTAIN_RELIEF_MIN_M}, or null, the far row is low rolling
   * hills instead of the mountain kit.
   */
  reliefMeters?: number | null;
}): SilhouettePlacement[] => {
  const { routeId, curve, mode, dominantProfile, assetScale } = args;
  // #957 FR2 — the far row draws authored mountains (m-01…m-09); the mid
  // row keeps the biome-keyed hills. A route's own `routeModels` (#449)
  // override both.
  const hillModels = args.routeModels && args.routeModels.length > 0
    ? args.routeModels
    : SILHOUETTE_CATALOGUE[silhouetteFamilyFor(dominantProfile)];
  const mountainous = (args.reliefMeters ?? 0) >= MOUNTAIN_RELIEF_MIN_M;
  const mountainModels = args.routeModels && args.routeModels.length > 0
    ? args.routeModels
    : mountainous
      ? MOUNTAIN_CATALOGUE
      : FALLBACK_FAR_ROW_MODELS;
  const sample = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  const out: SilhouettePlacement[] = [];
  for (const row of silhouetteRowsFor(mode)) {
    const distance = row === 'far' ? FAR_ROW_M : MID_ROW_M;
    const ownModels = Boolean(args.routeModels && args.routeModels.length > 0);
    // Rolling hills on the far row are drawn at the mid row's scale: low.
    const scale =
      (row === 'mid' || (!ownModels && !mountainous) ? MID_ROW_SCALE : ownModels ? FAR_ROW_SCALE : MOUNTAIN_ROW_SCALE) * assetScale;
    const models = row === 'far' ? mountainModels : hillModels;
    for (let i = 0; i < SILHOUETTES_PER_ROW; i += 1) {
      const h = (k: string) => floorHash(`${routeId}|silhouette|${row}|${i}|${k}`);
      const t = Math.min(0.999, (i + 0.2 + h('t') * 0.6) / SILHOUETTES_PER_ROW);
      curve.sample(t, sample);
      const sides = args.landSide ? [args.landSide === 'left' ? -1 : 1] : [-1, 1];
      const sign = sides[(i + (row === 'far' ? 1 : 0)) % sides.length];
      const tx = sample.tangent[0];
      const tz = sample.tangent[2];
      const len = Math.hypot(tx!, tz!) || 1;
      const px = -tz! / len;
      const pz = tx! / len;
      const off = sign! * distance * (0.9 + h('d') * 0.2);
      const along = (h('a') - 0.5) * distance * 0.5;
      const id = models[Math.floor(h('m') * models.length)];
      out.push({
        id: `${id}${SILHOUETTE_SUFFIX[row]}`,
        position: [sample.position[0]! + px * off + (tx! / len) * along, 0, sample.position[2]! + pz * off + (tz! / len) * along],
        // Face the course, give or take.
        rotationY: Math.atan2(tx!, tz!) + (sign! < 0 ? Math.PI / 2 : -Math.PI / 2) + (h('r') - 0.5) * 0.5,
        scale: scale * (0.85 + h('s') * 0.3),
        progress: t,
      });
    }
  }
  return out;
};

// #957 FR2 / FR6 — the sky-shader horizon ridge is gone. Distant mountains
// come only from the authored `m-*` kit drawn through `sceneryMeshPass`.
