/**
 * #1600 — the horizon panorama the water reflects where its screen-space
 * reflection (`waterSsr.ts`) finds nothing: the kit scenery (trees,
 * buildings, landmarks, hills) rendered once, from a point at the boat just
 * above the water, into a low band texture around the full horizon.
 *
 * The band is {@link PANORAMA_SLICES} perspective slices side by side, each
 * a 45° wedge of azimuth from {@link PANORAMA_ELEV_MIN_DEG} to
 * {@link PANORAMA_ELEV_MAX_DEG} of elevation. A slice is an ordinary
 * asymmetric frustum, so the bake is a plain raster pass and the lookup is
 * exact: the water projects its reflected ray into the slice it falls in.
 *
 * The bake is spread over frames, one slice a frame, into a back texture;
 * the water switches to it once every slice is in (`panoramaSchedule`). It
 * re-bakes when the boat has moved {@link PANORAMA_REBAKE_M} from where the
 * last bake stood, or when the kit has streamed new scenery in. The band
 * covers every azimuth, so turning (a basin) never needs a re-bake.
 *
 * Seen from the water, the panorama is parallax-corrected against a
 * cylinder of {@link PANORAMA_PROXY_RADIUS_M} around the bake point (as a
 * local cube map is against its box), so moving off the bake point keeps
 * the far bank where it belongs.
 *
 * `panoramaUv` and `panoramaLookupDir` are the CPU twins of the shader's
 * `panoramaAt` (`water.wgsl`), for tests.
 */
import type { Mat4 } from '../math/mat4';
import { mat4LookAt, mat4Multiply } from '../math/mat4';
import { WATER_SURFACE_Y } from './waterStrip';

export const PANORAMA_SLICES = 8;
export const PANORAMA_ELEV_MIN_DEG = -3;
export const PANORAMA_ELEV_MAX_DEG = 20;
/** The bake's eye above the water surface, metres. */
export const PANORAMA_EYE_HEIGHT_M = 0.5;
export const PANORAMA_NEAR_M = 2;
export const PANORAMA_FAR_M = 4000;
/** Re-bake once the boat is this far from the last bake point (FR2). */
export const PANORAMA_REBAKE_M = 150;
/** Kit streamed in since the last bake re-bakes it, but no sooner than this. */
export const PANORAMA_STREAM_REBAKE_S = 3;
/** The parallax proxy: a cylinder this wide round the bake point. */
export const PANORAMA_PROXY_RADIUS_M = 400;

const RAD = Math.PI / 180;
export const PANORAMA_TAN_TOP = Math.tan(PANORAMA_ELEV_MAX_DEG * RAD);
export const PANORAMA_TAN_BOTTOM = Math.tan(PANORAMA_ELEV_MIN_DEG * RAD);
export const PANORAMA_TAN_HALF = Math.tan(Math.PI / PANORAMA_SLICES);

type Vec3 = readonly [number, number, number];

/** Slice `k`'s centre azimuth (radians, clockwise from -Z toward +X). */
export const panoramaSliceYaw = (k: number): number => ((k + 0.5) * 2 * Math.PI) / PANORAMA_SLICES;

/** Azimuth of a direction, in [0, 2π): 0 along -Z, π/2 along +X. */
export const panoramaAzimuth = (dx: number, dz: number): number => {
  const a = Math.atan2(dx, -dz);
  return a < 0 ? a + 2 * Math.PI : a;
};

/** The perspective for every slice: 45° wide, the band's elevation tall. */
export const panoramaProjection = (out: Mat4): Mat4 => {
  const n = PANORAMA_NEAR_M;
  const f = PANORAMA_FAR_M;
  out.fill(0);
  out[0] = 1 / PANORAMA_TAN_HALF;
  out[5] = 2 / (PANORAMA_TAN_TOP - PANORAMA_TAN_BOTTOM);
  out[9] = (PANORAMA_TAN_TOP + PANORAMA_TAN_BOTTOM) / (PANORAMA_TAN_TOP - PANORAMA_TAN_BOTTOM);
  out[10] = f / (n - f);
  out[11] = -1;
  out[14] = (f * n) / (n - f);
  return out;
};

const projScratch = new Float32Array(16);
const viewScratch = new Float32Array(16);
const eyeScratch = new Float32Array(3);
const centreScratch = new Float32Array(3);
const UP = new Float32Array([0, 1, 0]);

/** The bake eye for a bake point. */
export const panoramaEye = (x: number, z: number): Vec3 => [x, WATER_SURFACE_Y + PANORAMA_EYE_HEIGHT_M, z];

/** View-projection of slice `k` seen from `eye`. */
export const panoramaSliceViewProj = (out: Mat4, k: number, eye: Vec3): Mat4 => {
  const yaw = panoramaSliceYaw(k);
  eyeScratch[0] = eye[0];
  eyeScratch[1] = eye[1];
  eyeScratch[2] = eye[2];
  centreScratch[0] = eye[0] + Math.sin(yaw);
  centreScratch[1] = eye[1];
  centreScratch[2] = eye[2] - Math.cos(yaw);
  mat4LookAt(viewScratch, eyeScratch, centreScratch, UP);
  return mat4Multiply(out, panoramaProjection(projScratch), viewScratch);
};

/**
 * Where a direction from the bake eye lands in the band: texture (u, v),
 * v down; null above the band (the sky stands in). Below the band it
 * clamps to the bottom row.
 */
export const panoramaUv = (dir: Vec3): { u: number; v: number } | null => {
  const az = panoramaAzimuth(dir[0], dir[2]);
  const k = Math.min(PANORAMA_SLICES - 1, Math.floor((az / (2 * Math.PI)) * PANORAMA_SLICES));
  const yaw = panoramaSliceYaw(k);
  const fwd = dir[0] * Math.sin(yaw) - dir[2] * Math.cos(yaw);
  const right = dir[0] * Math.cos(yaw) + dir[2] * Math.sin(yaw);
  if (fwd <= 1e-6) return null;
  const tanUp = dir[1] / fwd;
  if (tanUp > PANORAMA_TAN_TOP) return null;
  const local = 0.5 + (0.5 * right) / fwd / PANORAMA_TAN_HALF;
  const v = Math.min(1, (PANORAMA_TAN_TOP - tanUp) / (PANORAMA_TAN_TOP - PANORAMA_TAN_BOTTOM));
  return { u: (k + local) / PANORAMA_SLICES, v };
};

/**
 * The direction to look up for a reflected ray `r` leaving the water at
 * `p`: where the ray meets the proxy cylinder round the bake point, seen
 * from the bake eye. A ray that never meets it (the water is outside the
 * cylinder, looking out) keeps its own direction.
 */
export const panoramaLookupDir = (p: Vec3, r: Vec3, eye: Vec3, radius = PANORAMA_PROXY_RADIUS_M): Vec3 => {
  const px = p[0] - eye[0];
  const pz = p[2] - eye[2];
  const a = r[0] * r[0] + r[2] * r[2];
  const b = px * r[0] + pz * r[2];
  const c = px * px + pz * pz - radius * radius;
  const disc = b * b - a * c;
  if (a < 1e-8 || disc < 0) return r;
  const t = (-b + Math.sqrt(disc)) / a;
  if (t <= 0) return r;
  const hx = p[0] + r[0] * t - eye[0];
  const hy = p[1] + r[1] * t - eye[1];
  const hz = p[2] + r[2] * t - eye[2];
  const len = Math.hypot(hx, hy, hz) || 1;
  return [hx / len, hy / len, hz / len];
};

/** What the scheduler remembers between frames. */
export interface PanoramaBakeState {
  /** Where the live (front) panorama was baked; null before the first. */
  origin: { x: number; z: number } | null;
  /** The bake in progress: its point and the next slice; null when idle. */
  pending: { x: number; z: number; slice: number } | null;
  /** The kit's caster version the last bake started from. */
  casterVersion: number;
  /** Seconds since the last bake started. */
  sinceBake: number;
}

export const createPanoramaBakeState = (): PanoramaBakeState => ({ origin: null, pending: null, casterVersion: -1, sinceBake: 0 });

/** This frame's bake work: the slice to render from `x, z`, and whether it completes the bake. */
export interface PanoramaBakeStep {
  slice: number;
  x: number;
  z: number;
  completes: boolean;
}

/**
 * #1600 FR2 — one slice a frame. A bake starts when there is none yet, when
 * the boat is {@link PANORAMA_REBAKE_M} from the last bake point, or when the
 * kit has changed and {@link PANORAMA_STREAM_REBAKE_S} have passed.
 */
export const panoramaSchedule = (
  state: PanoramaBakeState,
  frame: { x: number; z: number; dt: number; casterVersion: number },
): PanoramaBakeStep | null => {
  state.sinceBake += Math.max(0, frame.dt);
  if (!state.pending) {
    const o = state.origin;
    const moved = !o || Math.hypot(frame.x - o.x, frame.z - o.z) > PANORAMA_REBAKE_M;
    const streamed = frame.casterVersion !== state.casterVersion && state.sinceBake >= PANORAMA_STREAM_REBAKE_S;
    if (!moved && !streamed) return null;
    state.pending = { x: frame.x, z: frame.z, slice: 0 };
    state.casterVersion = frame.casterVersion;
    state.sinceBake = 0;
  }
  const p = state.pending;
  const step = { slice: p.slice, x: p.x, z: p.z, completes: p.slice === PANORAMA_SLICES - 1 };
  p.slice += 1;
  if (step.completes) {
    state.origin = { x: p.x, z: p.z };
    state.pending = null;
  }
  return step;
};

/** #1600 — where the water finds the live panorama (`packWaterFx`): the bake eye. */
export interface PanoramaFx {
  eyeX: number;
  eyeY: number;
  eyeZ: number;
}

const w = (n: number): string => (Number.isInteger(n) ? `${n}.0` : `${n}`);

/** The panorama's constants for `water.wgsl`'s `panoramaAt`. */
/**
 * How the water reads the panorama so the far shore reflects as a smeared
 * band, not outlined blobs (laptop, 12-20): the lookup ray leaves a normal
 * this share of the way from straight up to the wave normal, and the
 * sample is a 3×3 grid this many texels apart (twice that down the slice).
 */
export const PANORAMA_NORMAL_SHARE = 0.35;
export const PANORAMA_BLUR_TEXELS = 1.5;

/**
 * #1615 — the panorama is only true near the horizon. It is baked from
 * just over the water, so a tree or boathouse near the bake point is baked
 * high in the band, and the 400 m parallax proxy then lays it on the water
 * beside the boat as a dark-rimmed patch (laptop, 12-21: switching the
 * panorama off was the only thing that removed them). Lookups above
 * {@link PANORAMA_FADE_ELEV_LO_DEG} fade to the sky by
 * {@link PANORAMA_FADE_ELEV_HI_DEG}; water further than ~50 m from the chase
 * camera looks lower than that and keeps the far shore in full.
 */
export const PANORAMA_FADE_ELEV_LO_DEG = 3;
export const PANORAMA_FADE_ELEV_HI_DEG = 6;
export const PANORAMA_FADE_TAN_LO = Math.tan(PANORAMA_FADE_ELEV_LO_DEG * RAD);
export const PANORAMA_FADE_TAN_HI = Math.tan(PANORAMA_FADE_ELEV_HI_DEG * RAD);

/** How much of the panorama a lookup at elevation tangent `tanUp` keeps (CPU twin of `panoramaAt`'s fade). */
export const panoramaElevationFade = (tanUp: number): number => {
  const t = Math.max(0, Math.min(1, (tanUp - PANORAMA_FADE_TAN_LO) / (PANORAMA_FADE_TAN_HI - PANORAMA_FADE_TAN_LO)));
  return 1 - t * t * (3 - 2 * t);
};

/**
 * #1615 (laptop pass 5) — the panorama a water fragment keeps: the fade by
 * the flat mirror ray's elevation (from `toEye`, unit, water to camera; no
 * wave moves it, so near water stays out however a wave tilts its ray) times
 * the fade by the lookup ray's own `lookupTan`. CPU twin of `water.wgsl`.
 */
export const panoramaWaterFade = (toEye: readonly [number, number, number], lookupTan: number): number =>
  panoramaElevationFade(toEye[1] / Math.max(Math.hypot(toEye[0], toEye[2]), 1e-4)) * panoramaElevationFade(lookupTan);

type Rgb = readonly [number, number, number];

/**
 * The reflected colour where the panorama sample `pano` (premultiplied, as
 * the bake writes opaque texels over a clear target) lies over the sky,
 * `guard` the near-bank fade. CPU twin of `water.wgsl`'s blend: a filtered
 * edge texel half covered by land gives half sky, half land, never the
 * black that a straight-alpha mix pulled into every edge (laptop, 12-20).
 */
export const panoramaBlend = (sky: Rgb, pano: readonly [number, number, number, number], guard: number): [number, number, number] => [
  sky[0] * (1 - pano[3] * guard) + pano[0] * guard,
  sky[1] * (1 - pano[3] * guard) + pano[1] * guard,
  sky[2] * (1 - pano[3] * guard) + pano[2] * guard,
];

export const PANORAMA_WGSL = /* wgsl */ `
const PANORAMA_SLICES: f32 = ${w(PANORAMA_SLICES)};
const PANORAMA_TAN_TOP: f32 = ${w(PANORAMA_TAN_TOP)};
const PANORAMA_TAN_BOTTOM: f32 = ${w(PANORAMA_TAN_BOTTOM)};
const PANORAMA_TAN_HALF: f32 = ${w(PANORAMA_TAN_HALF)};
const PANORAMA_PROXY_RADIUS_M: f32 = ${w(PANORAMA_PROXY_RADIUS_M)};
const PANORAMA_NORMAL_SHARE: f32 = ${w(PANORAMA_NORMAL_SHARE)};
const PANORAMA_BLUR_TEXELS: f32 = ${w(PANORAMA_BLUR_TEXELS)};
const PANORAMA_FADE_TAN_LO: f32 = ${PANORAMA_FADE_TAN_LO.toFixed(6)};
const PANORAMA_FADE_TAN_HI: f32 = ${PANORAMA_FADE_TAN_HI.toFixed(6)};
`;
