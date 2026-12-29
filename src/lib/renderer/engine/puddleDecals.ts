/**
 * Puddle decals at the oar extraction points (#1164, follow-up to #1129 FR4).
 *
 * The oar-splash pass (#571) already pops a short-lived foam ring at the
 * catch (phase 0) and finish (phase 0.5). A real rowing puddle is the
 * larger swirl that the blade leaves on the water as it exits — it sits
 * on the surface for several seconds and drifts away behind the boat as
 * the shell runs on.
 *
 * This module runs a separate, longer-lifetime pool for those puddles. A
 * pair spawns at each extraction instant, which — in warped-phase terms
 * (#1128) — is the moment the warped phase crosses
 * `0.5 + EXTRACTION_FRAC × 0.5` ( = 0.54, with `EXTRACTION_FRAC` from
 * `oarBlade.ts`): the blade has just lifted off the water. Each ring then
 * expands and fades linearly over `PUDDLE_LIFETIME_SEC` seconds.
 *
 * Every boat on the scene (player, ghost, fleet, remote fleet) feeds the
 * same pool through `updatePuddleDecals`; the caller passes its own
 * `boatKey` so each boat keeps its own last-phase tracker and a stopped
 * boat spawns nothing even when another is still rowing.
 *
 * Pool layout per particle (4 floats = one `vec4<f32>` read in WGSL):
 *   [0..3]  x, z, age, lifetime
 */

import { EXTRACTION_FRAC } from '../plan/oarBlade';
import { WATER_SURFACE_Y } from '../plan/waterStrip';

/** vec4<f32> per particle — stored flat as a Float32Array. */
export const PUDDLE_FLOATS_PER_PARTICLE = 4;
/**
 * Pool holds up to 30 boats × 12 live particles (6 strokes × 2 blades at
 * 30 spm over the 6 s lifetime), plus slack for brief bursts. One
 * `vec4<f32>` each, so the whole pool is 6 KB — fine for a per-frame
 * upload.
 */
export const PUDDLE_POOL_SIZE_DEFAULT = 384;
/** Rings are fully faded by ~6 s after spawn (AC). */
export const PUDDLE_LIFETIME_SEC = 6.0;
/** Blade-tip lateral offset from the hull centreline, same as the splash pass. */
export const PUDDLE_LATERAL_OFFSET_METRES = 2.4;
/** Mirrored into `puddleDecals.wgsl` — kept in sync by a unit test. */
export const PUDDLE_START_RADIUS_METRES = 0.2;
export const PUDDLE_END_RADIUS_METRES = 0.8;
/** The flat ring sits a hair above the water, out of z-fighting with the surface. */
export const PUDDLE_Y = WATER_SURFACE_Y + 0.02;

/**
 * Extraction instant — the warped-phase boundary each boat has to cross
 * to spawn a new pair. Matches the issue's
 * `0.5 + EXTRACTION_FRAC × 0.5` (= 0.54 with `EXTRACTION_FRAC = 0.08`).
 */
export const PUDDLE_EXTRACTION_PHASE = 0.5 + EXTRACTION_FRAC * 0.5;

export interface PuddleDecalState {
  readonly pool: Float32Array;
  readonly size: number;
  readonly lifetimeSec: number;
  cursor: number;
  spawnCount: number;
  /** `boatKey → lastWarpedPhase` so each boat detects its own crossings. */
  readonly lastPhase: Map<string, number>;
}

export const createPuddleDecalState = (
  size = PUDDLE_POOL_SIZE_DEFAULT,
  lifetimeSec = PUDDLE_LIFETIME_SEC,
): PuddleDecalState => ({
  pool: new Float32Array(size * PUDDLE_FLOATS_PER_PARTICLE),
  size,
  lifetimeSec,
  cursor: 0,
  spawnCount: 0,
  lastPhase: new Map(),
});

const ageAll = (state: PuddleDecalState, dt: number): void => {
  const d = dt > 0 ? dt : 0;
  const stride = PUDDLE_FLOATS_PER_PARTICLE;
  const pool = state.pool;
  for (let i = 0; i < state.size; i += 1) {
    const base = i * stride;
    if ((pool[base + 3] ?? 0) <= 0) continue;
    pool[base + 2] = (pool[base + 2] ?? 0) + d;
  }
};

const spawnOne = (state: PuddleDecalState, x: number, z: number): void => {
  const base = state.cursor * PUDDLE_FLOATS_PER_PARTICLE;
  state.pool[base + 0] = x;
  state.pool[base + 1] = z;
  state.pool[base + 2] = 0;
  state.pool[base + 3] = state.lifetimeSec;
  state.cursor = (state.cursor + 1) % state.size;
  state.spawnCount += 1;
};

/** True when `prev → curr` crosses `boundary` inside `[0, 1)`. Mirrors
 *  `oarSplashParticles.ts`, including the 1→0 wrap case. */
const crossedBoundary = (prev: number, curr: number, boundary: number): boolean => {
  if (prev < boundary && curr >= boundary) return true;
  if (curr < prev) {
    if (boundary === 0) return true;
    if (boundary > prev || boundary <= curr) return true;
  }
  return false;
};

export interface UpdatePuddleArgs {
  boatKey: string;
  boatWorldX: number;
  boatWorldZ: number;
  boatHeadingRadians: number;
  warpedPhase: number;
  /** `strokeAmplitude` for this boat. ≤ 0 (stopped / idle) suppresses spawns. */
  strokeAmplitude: number;
  dtSeconds: number;
  /** `oar-water` — where the spoons leave the water; absent puts the pair abeam of the hull's middle. */
  blades?: { readonly portX: number; readonly portZ: number; readonly stbdX: number; readonly stbdZ: number } | undefined;
}

/**
 * Advance the pool by `dt` and spawn a pair of ring decals at the two
 * blade tips when this boat's warped phase crosses
 * `PUDDLE_EXTRACTION_PHASE`. Call once per boat per frame.
 *
 * `ageAll` is a no-op the first time a given `boatKey` is seen; the
 * caller is expected to call for the same boat each frame as long as it
 * exists. Age advances once per call anyway — the caller controls `dt`.
 */
export const updatePuddleDecals = (state: PuddleDecalState, args: UpdatePuddleArgs): void => {
  // Age the pool for this update. With N boats per frame this accumulates
  // N·dt — intentional: the pool is shared and every call represents one
  // dt-worth of real time passing. Callers typically pass dt=0 on all but
  // the first boat each frame, or let the sum work out (the pool is
  // bounded so overflow is harmless).
  ageAll(state, args.dtSeconds);
  const prev = state.lastPhase.get(args.boatKey);
  state.lastPhase.set(args.boatKey, args.warpedPhase);
  if (prev === undefined) return;
  if (!(args.strokeAmplitude > 0)) return;
  if (!crossedBoundary(prev, args.warpedPhase, PUDDLE_EXTRACTION_PHASE)) return;
  if (args.blades) {
    spawnOne(state, args.blades.portX, args.blades.portZ);
    spawnOne(state, args.blades.stbdX, args.blades.stbdZ);
    return;
  }
  const sinH = Math.sin(args.boatHeadingRadians);
  const cosH = Math.cos(args.boatHeadingRadians);
  const starboardX = cosH;
  const starboardZ = -sinH;
  const portX = args.boatWorldX - starboardX * PUDDLE_LATERAL_OFFSET_METRES;
  const portZ = args.boatWorldZ - starboardZ * PUDDLE_LATERAL_OFFSET_METRES;
  const stbdX = args.boatWorldX + starboardX * PUDDLE_LATERAL_OFFSET_METRES;
  const stbdZ = args.boatWorldZ + starboardZ * PUDDLE_LATERAL_OFFSET_METRES;
  spawnOne(state, portX, portZ);
  spawnOne(state, stbdX, stbdZ);
};

export const activePuddleCount = (state: PuddleDecalState): number => {
  let n = 0;
  const stride = PUDDLE_FLOATS_PER_PARTICLE;
  for (let i = 0; i < state.size; i += 1) {
    const base = i * stride;
    const lifetime = state.pool[base + 3] ?? 0;
    if (lifetime <= 0) continue;
    if ((state.pool[base + 2] ?? 0) < lifetime) n += 1;
  }
  return n;
};
