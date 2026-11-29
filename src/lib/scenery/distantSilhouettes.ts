/**
 * #725 FR9 — distant silhouettes: hills, wooded ridges, bluffs, skylines and
 * islets standing kilometres off the course, so the horizon reads as land
 * receding into the haze rather than a hard edge.
 *
 * Two rows of kit models (no runtime geometry, #623):
 *  - the far row (D a): nine per route at about 4 km, on `medium` and up,
 *    drawn now that the camera reaches 5 km (`CAMERA_FAR_M`);
 *  - the middle row (D c): nine at about 2 km, scaled to half the far row.
 * Past both, the sky pass draws a ridge line on the horizon itself (D b,
 * `HORIZON_RIDGE_WGSL` in `passes/sky.wgsl`) on every tier.
 *
 * Which models: the route's own silhouettes from `route-placements.json`
 * (#449) where it lists any (`lateralOffsetMeters` of a kilometre or more),
 * else a catalogue keyed by the route's dominant biome. Positions come from
 * a hash of the route id, so a route looks the same on every ride.
 *
 * Each placement's id carries an `@far` / `@mid` suffix: the same GLB, drawn
 * with no draw-distance limit, no shadow, and as a silhouette in the sky's
 * colour (`SILHOUETTE_STRENGTH`) instead of the haze that would hide it.
 */
import type { SceneryProfile } from '../services/routeEnrichmentService';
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
/** How dark against the sky each row's silhouette is (0 invisible .. 1 strongest). */
export const SILHOUETTE_STRENGTH: Record<SilhouetteRow, number> = { far: 0.32, mid: 0.5 };

export type SilhouetteRow = 'far' | 'mid';

/** The id suffix that marks a row; strip it with {@link silhouetteBaseId} for the GLB. */
export const SILHOUETTE_SUFFIX: Record<SilhouetteRow, string> = { far: '@far', mid: '@mid' };

export const silhouetteRowOf = (id: string): SilhouetteRow | null =>
  id.endsWith(SILHOUETTE_SUFFIX.far) ? 'far' : id.endsWith(SILHOUETTE_SUFFIX.mid) ? 'mid' : null;

/** The kit model a (possibly suffixed) id draws. */
export const silhouetteBaseId = (id: string): string => id.replace(/@(far|mid)$/, '');

/** Kit backdrop models per biome family. */
export const SILHOUETTE_CATALOGUE: Readonly<Record<'wooded' | 'open' | 'built' | 'coast', readonly string[]>> = {
  wooded: ['f11-hillside-wooded', 'f45-treeline-strip', 'f46-hill-ridge-far'],
  open: ['f10-ridge-rolling-meadow', 'f46-hill-ridge-far', 'f12-bluff-steep'],
  built: ['f47-skyline-strip', 'f46-hill-ridge-far', 'f10-ridge-rolling-meadow'],
  coast: ['g12-islet-sandy-scrub', 'f12-bluff-steep', 'f46-hill-ridge-far'],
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
}): SilhouettePlacement[] => {
  const { routeId, curve, mode, dominantProfile, assetScale } = args;
  const models = args.routeModels && args.routeModels.length > 0
    ? args.routeModels
    : SILHOUETTE_CATALOGUE[silhouetteFamilyFor(dominantProfile)];
  const sample = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  const out: SilhouettePlacement[] = [];
  for (const row of silhouetteRowsFor(mode)) {
    const distance = row === 'far' ? FAR_ROW_M : MID_ROW_M;
    const scale = (row === 'far' ? FAR_ROW_SCALE : MID_ROW_SCALE) * assetScale;
    for (let i = 0; i < SILHOUETTES_PER_ROW; i += 1) {
      const h = (k: string) => floorHash(`${routeId}|silhouette|${row}|${i}|${k}`);
      const t = Math.min(0.999, (i + 0.2 + h('t') * 0.6) / SILHOUETTES_PER_ROW);
      curve.sample(t, sample);
      const sides = args.landSide ? [args.landSide === 'left' ? -1 : 1] : [-1, 1];
      const sign = sides[(i + (row === 'far' ? 1 : 0)) % sides.length];
      const tx = sample.tangent[0];
      const tz = sample.tangent[2];
      const len = Math.hypot(tx, tz) || 1;
      const px = -tz / len;
      const pz = tx / len;
      const off = sign * distance * (0.9 + h('d') * 0.2);
      const along = (h('a') - 0.5) * distance * 0.5;
      const id = models[Math.floor(h('m') * models.length)];
      out.push({
        id: `${id}${SILHOUETTE_SUFFIX[row]}`,
        position: [sample.position[0] + px * off + (tx / len) * along, 0, sample.position[2] + pz * off + (tz / len) * along],
        // Face the course, give or take.
        rotationY: Math.atan2(tx, tz) + (sign < 0 ? Math.PI / 2 : -Math.PI / 2) + (h('r') - 0.5) * 0.5,
        scale: scale * (0.85 + h('s') * 0.3),
        progress: t,
      });
    }
  }
  return out;
};

/**
 * #725 FR9 (D b) — past both rows, a ridge line on the horizon itself, drawn
 * by the sky pass on every tier: a low, rolling skyline a fraction of a
 * degree to a degree and a half above the horizon, the sky's colour darkened
 * by {@link HORIZON_RIDGE_STRENGTH}. It is shading on the sky dome (a retained
 * #623 exception), not geometry.
 */
export const HORIZON_RIDGE_MIN_DEG = 0.25;
export const HORIZON_RIDGE_MAX_DEG = 1.4;
export const HORIZON_RIDGE_STRENGTH = 0.2;

const ridgeOctave = (x: number): number => {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  const hash = (n: number) => {
    const s = Math.sin(n * 127.1) * 43758.5453;
    return s - Math.floor(s);
  };
  return hash(i) + (hash(i + 1) - hash(i)) * u;
};

/** The ridge's height above the horizon at world azimuth `az` (radians), degrees. */
export const horizonRidgeDeg = (az: number): number => {
  const x = (az / (2 * Math.PI) + 0.5) * 24;
  const n = ridgeOctave(x) * 0.6 + ridgeOctave(x * 2.7 + 13) * 0.3 + ridgeOctave(x * 7.1 + 41) * 0.1;
  return HORIZON_RIDGE_MIN_DEG + (HORIZON_RIDGE_MAX_DEG - HORIZON_RIDGE_MIN_DEG) * n;
};

/** The shader twin; `horizonRidge(ray, col)` darkens the sky below the ridge line. */
export const HORIZON_RIDGE_WGSL = /* wgsl */ `
const HORIZON_RIDGE_MIN_DEG: f32 = ${HORIZON_RIDGE_MIN_DEG.toFixed(3)};
const HORIZON_RIDGE_MAX_DEG: f32 = ${HORIZON_RIDGE_MAX_DEG.toFixed(3)};
const HORIZON_RIDGE_STRENGTH: f32 = ${HORIZON_RIDGE_STRENGTH.toFixed(3)};
fn ridgeHash(n: f32) -> f32 {
  return fract(sin(n * 127.1) * 43758.5453);
}
fn ridgeOctave(x: f32) -> f32 {
  let i = floor(x);
  let f = x - i;
  let u = f * f * (3.0 - 2.0 * f);
  return mix(ridgeHash(i), ridgeHash(i + 1.0), u);
}
fn horizonRidgeDeg(az: f32) -> f32 {
  let x = (az / 6.2831853 + 0.5) * 24.0;
  let n = ridgeOctave(x) * 0.6 + ridgeOctave(x * 2.7 + 13.0) * 0.3 + ridgeOctave(x * 7.1 + 41.0) * 0.1;
  return HORIZON_RIDGE_MIN_DEG + (HORIZON_RIDGE_MAX_DEG - HORIZON_RIDGE_MIN_DEG) * n;
}
fn horizonRidge(ray: vec3<f32>, col: vec3<f32>) -> vec3<f32> {
  let elev = degrees(asin(clamp(ray.y, -1.0, 1.0)));
  let ridge = horizonRidgeDeg(atan2(ray.x, ray.z));
  // A soft edge a hundredth of a degree wide, so the line does not shimmer.
  let below = 1.0 - smoothstep(ridge - 0.04, ridge + 0.04, elev);
  return mix(col, col * vec3<f32>(0.68, 0.73, 0.82), HORIZON_RIDGE_STRENGTH * below);
}
`;
