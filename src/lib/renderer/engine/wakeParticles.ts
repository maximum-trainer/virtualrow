/**
 * Hull wake particles (#571 slice: water-wake / foam under the hull).
 *
 * A tiny CPU particle system: spawn a foam patch at the boat's stern every
 * ~`spawnIntervalSec`, let it spread and fade to zero over `lifetimeSec`.
 * Rendered by `passes/wakeParticles.ts` as quads lying flat on the water
 * (#722 VP-04 FR1), sized and faded by `wakeSpriteParams`.
 *
 * The pool is a fixed-size ring buffer so updates and GPU writes are
 * allocation-free each frame. The particle count caps the GPU draw, so a
 * stuck-high spawn rate can only ever waste one frame's slots before the
 * ring overwrites itself.
 *
 * Pure TypeScript — no GPU surface — so the unit tests can exercise
 * spawn, age, fade and world-position maths without a device.
 */

import { WATER_SURFACE_Y } from '../plan/waterStrip';
import type { GraphicsFeatureFlags } from '../../scene/graphicsFeatures';

/** How much state each particle carries. The GPU-side storage buffer
 *  reads particles as pairs of `vec4<f32>` (vertex shader indexes
 *  `particles[ii*2]` + `particles[ii*2+1]`), so the stride is 8 floats
 *  / 32 bytes per instance. Layout:
 *    [0..3]  x, y, z, age
 *    [4..7]  lifetime, size, seed, strength
 *  `seed` varies the shader's foam break-up per particle; `size` is the
 *  spread multiplier on `wakeSpriteParams`' radius and `strength` the
 *  height (opacity) multiplier, both set from the boat speed at spawn
 *  (#1166). */
export const WAKE_FLOATS_PER_PARTICLE = 8;

/** Default pool size — enough for the stern wash plus the #1166 bow wave
 *  at full speed (4 particles per 0.07 s × 3 s ≈ 172 live), with headroom.
 *  The interval stays above 0.0625 s so pairs at 4 m/s keep #722 FR3's
 *  0.25 m spacing. */
export const WAKE_POOL_SIZE_DEFAULT = 256;

/** How long each particle lives (seconds). #1166 raised it from 1.6 s and
 *  the spawn rate below, within #722's per-patch caps, so the overlapping
 *  patches build a trail that reads on a GPU (~12 m behind at 2:00 pace). */
export const WAKE_LIFETIME_SEC_DEFAULT = 3;

/**
 * `wake-natural` — a racing shell leaves almost no foam: a faint turbulent
 * line off the stern that is gone a few metres behind, not a trail of white
 * like a launch's. Shorter-lived patches overlap less, so the trail no
 * longer saturates to white (the shader thins each one too).
 */
export const WAKE_NATURAL_LIFETIME_SEC = 1.0;

/** How long a wake patch lives under the graphics flags. */
export const wakeLifetimeSec = (graphics: GraphicsFeatureFlags | undefined): number =>
  graphics?.['wake-natural'] === true ? WAKE_NATURAL_LIFETIME_SEC : WAKE_LIFETIME_SEC_DEFAULT;

/** Shortest interval between spawns. Each spawn drops two particles —
 *  one for the port side of the stern, one for starboard — so the real
 *  spawn rate is 2 / spawnInterval. */
export const WAKE_SPAWN_INTERVAL_SEC_DEFAULT = 0.07;

/**
 * `wake-world-noise` (with `wake-natural`) — twice as often, so a young
 * natural patch (~0.1 m soft core) overlaps the next at racing speed
 * instead of leaving a string of blobs. The short natural life keeps the
 * live count (~115) inside the pool; the 3 s launch trail would not fit.
 */
export const wakeSpawnIntervalSec = (graphics: GraphicsFeatureFlags | undefined): number =>
  graphics?.['wake-world-noise'] === true && graphics['wake-natural'] === true ? WAKE_SPAWN_INTERVAL_SEC_DEFAULT / 2 : WAKE_SPAWN_INTERVAL_SEC_DEFAULT;

/** Lateral offset either side of the stern where particles emerge. */
export const WAKE_HALF_WIDTH_METRES = 0.45;

/** `wake-natural` — a single scull's stern is about 0.1 m wide, so its
 *  wash is one narrow streak; at ±0.45 m the pair drew two pale lines. */
export const WAKE_NATURAL_HALF_WIDTH_METRES = 0.08;

export const wakeHalfWidthMetres = (graphics: GraphicsFeatureFlags | undefined): number =>
  graphics?.['wake-natural'] === true ? WAKE_NATURAL_HALF_WIDTH_METRES : WAKE_HALF_WIDTH_METRES;

/** How far behind the boat origin the stern sits (hull is ~8 m long;
 *  origin is at the midship line in the loaded shell GLB). */
export const WAKE_STERN_OFFSET_METRES = -3.4;

/** #1166 — the bow wave spawns this far ahead of the boat origin (the
 *  8.2 m shell's bow is at +4.1 m; the wave breaks just behind the tip). */
export const WAKE_BOW_OFFSET_METRES = 3.9;

/** #1166 — lateral offset of the bow-wave pair: the hull's half-beam at
 *  the bow, so the wave peels off either side of the shell. */
export const WAKE_BOW_HALF_WIDTH_METRES = 0.15;

/** #1166 — patch spread (size multiplier) at the slowest moving speed. */
export const WAKE_MIN_SPREAD = 0.5;
/** #1166 — patch height (opacity multiplier) at the slowest moving speed. */
export const WAKE_MIN_STRENGTH = 0.35;

const clamp01 = (x: number): number => (x > 0 ? (x < 1 ? x : 1) : 0);

/**
 * #1166 — spread multiplier for a wake patch spawned at `intensity`
 * (`bowWaveIntensity(speedMps)`, 0..1). Linear, so it has no step.
 */
export const wakeSpread = (intensity: number): number =>
  WAKE_MIN_SPREAD + (1 - WAKE_MIN_SPREAD) * clamp01(intensity);

/** #1166 — height (opacity) multiplier for a wake patch spawned at `intensity`. */
export const wakeStrength = (intensity: number): number =>
  WAKE_MIN_STRENGTH + (1 - WAKE_MIN_STRENGTH) * clamp01(intensity);

/**
 * #1166 — the boat speed the wake reads: the monitor's pace (stable over
 * the stroke) when there is one, else the speed measured from the boat's
 * own travel. Never negative.
 */
export const wakeSpeedMps = (paceSPer500: number, measuredSpeedMps: number): number => {
  if (Number.isFinite(paceSPer500) && paceSPer500 > 0) return 500 / paceSPer500;
  return Number.isFinite(measuredSpeedMps) && measuredSpeedMps > 0 ? measuredSpeedMps : 0;
};

/** FR1: foam lies this far above the water surface, enough to win the
 *  depth test against the water without visibly floating. */
export const WAKE_WATER_BIAS_METRES = 0.02;
export const WAKE_FOAM_Y = WATER_SURFACE_Y + WAKE_WATER_BIAS_METRES;

/**
 * #1166 — the water pass rolls its surface up and down by up to
 * 0.18 + 0.09 m (`water.wgsl` vs_main), interpolated across strip rows
 * ~10 m apart, so foam laid 2 cm above the still-water plane spends long
 * stretches *under* the drawn surface and loses the depth test: the wake
 * never showed on a GPU. The vertex shader slides each foam corner toward
 * the camera along its own view ray (same pixel, nearer depth) far enough
 * that the point clears a surface raised by this much.
 */
export const WAKE_SWELL_CLEARANCE_METRES = 0.3;
/** #1166 — cap on that slide, so far foam can't leap in front of the hull. */
export const WAKE_MAX_DEPTH_PULL_METRES = 2;

/**
 * #1166 — CPU twin of the vertex shader's depth pull: metres to move a
 * foam point toward the camera along the view ray. `distance` is the
 * point's distance to the camera, `rise` the camera's height above it.
 * Uncapped, the moved point sits {@link WAKE_SWELL_CLEARANCE_METRES}
 * higher than the original (similar triangles), i.e. above the swell.
 */
export const wakeDepthPullMetres = (distance: number, rise: number): number => {
  if (!(distance > 0)) return 0;
  const r = Math.max(rise, 0.05);
  return Math.min((WAKE_SWELL_CLEARANCE_METRES * distance) / r, WAKE_MAX_DEPTH_PULL_METRES, 0.5 * distance);
};

/** FR2: radius of a patch when it spawns and when it dies. */
export const WAKE_START_RADIUS_METRES = 0.22;
export const WAKE_END_RADIUS_METRES = 0.85;
/** FR2: the most opaque a patch ever gets. */
export const WAKE_PEAK_ALPHA = 0.35;

/** FR3: a jump in boat position longer than this between two frames is a
 *  teleport (lap seam, restart), not travel, so catch-up spawns are not
 *  strung along it. #1190 FR4 also uses this threshold to clear every live
 *  particle, so the old-position foam does not smear to the new one. */
export const WAKE_MAX_INTERPOLATION_METRES = 10;

const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * Radius and alpha of a wake patch at `lifeFrac` in [0, 1]. Mirrored by
 * `wakeParticles.wgsl`: fades in over the first 15 % of its life (the
 * boat is still over it), then out from 40 % on.
 */
export const wakeSpriteParams = (lifeFrac: number): { radius: number; alpha: number } => {
  const f = Math.max(0, Math.min(1, lifeFrac));
  const radius = WAKE_START_RADIUS_METRES + (WAKE_END_RADIUS_METRES - WAKE_START_RADIUS_METRES) * f;
  const alpha = smoothstep(0, 0.15, f) * (1 - smoothstep(0.4, 1, f)) * WAKE_PEAK_ALPHA;
  return { radius, alpha };
};

/** Pool state. Mutable in place — never recreate per frame. */
export interface WakeState {
  readonly pool: Float32Array;
  readonly size: number;
  readonly lifetimeSec: number;
  readonly spawnIntervalSec: number;
  /** Lateral offset of the stern pair either side of the keel (m). */
  readonly halfWidthMetres: number;
  /** Ring-buffer write cursor (0..size-1). */
  cursor: number;
  /** Emission-clock seconds remaining before the next spawn. The clock
   *  runs at `intensity` × real time (#1166), so it stands still at rest. */
  secondsUntilNextSpawn: number;
  /** How many particles have ever been spawned (test helper + telemetry). */
  spawnCount: number;
  /** Boat position at the end of the previous update (FR3); NaN before the first. */
  lastBoatX: number;
  lastBoatZ: number;
}

export const createWakeState = (
  size = WAKE_POOL_SIZE_DEFAULT,
  lifetimeSec = WAKE_LIFETIME_SEC_DEFAULT,
  spawnIntervalSec = WAKE_SPAWN_INTERVAL_SEC_DEFAULT,
  halfWidthMetres = WAKE_HALF_WIDTH_METRES,
): WakeState => ({
  pool: new Float32Array(size * WAKE_FLOATS_PER_PARTICLE),
  size,
  lifetimeSec,
  spawnIntervalSec,
  halfWidthMetres,
  cursor: 0,
  // Prime the clock to the full interval so the first `updateWake` with
  // `dt = spawnIntervalSec` fires exactly one spawn (2 particles), not two.
  secondsUntilNextSpawn: spawnIntervalSec,
  spawnCount: 0,
  lastBoatX: Number.NaN,
  lastBoatZ: Number.NaN,
});

/** Advance every particle's `age` by `dt`. Negative dt is clamped to 0. */
const ageAll = (state: WakeState, dt: number): void => {
  const d = dt > 0 ? dt : 0;
  const stride = WAKE_FLOATS_PER_PARTICLE;
  const pool = state.pool;
  for (let i = 0; i < state.size; i += 1) {
    const base = i * stride;
    const lifetime = pool[base + 4];
    if (lifetime! <= 0) continue; // never spawned
    pool[base + 3]! += d; // age
  }
};

/** Spawn one particle at the given world XZ, already `age` seconds old. */
const spawnOne = (
  state: WakeState,
  x: number,
  z: number,
  age: number,
  size = 1,
  strength = 1,
): void => {
  const base = state.cursor * WAKE_FLOATS_PER_PARTICLE;
  state.pool[base + 0] = x;
  state.pool[base + 1] = WAKE_FOAM_Y;
  state.pool[base + 2] = z;
  state.pool[base + 3] = age;
  state.pool[base + 4] = state.lifetimeSec;
  state.pool[base + 5] = size; // spread multiplier on wakeSpriteParams' radius
  state.pool[base + 6] = (state.spawnCount * 0.618034) % 1; // break-up seed
  state.pool[base + 7] = strength; // height (opacity) multiplier, #1166
  state.cursor = (state.cursor + 1) % state.size;
  state.spawnCount += 1;
};

/** #1166 — per-frame speed scaling for {@link updateWake}. */
export interface WakeSpeedOptions {
  /** `bowWaveIntensity(speedMps)` in [0, 1]; scales the emission rate,
   *  the spread and the height. Default 1 (the pre-#1166 full wake). */
  readonly intensity?: number;
  /** Also emit the bow-wave pair at the bow. Default false. */
  readonly bowWave?: boolean;
}

/**
 * Run one frame of the wake system. Idle (`isMoving = false`) ages
 * particles but spawns nothing — the trail dies down behind a stationary
 * boat. Call once per frame from the ride loop.
 *
 * FR3: when a frame is long enough to owe several spawns, each one is
 * placed where the stern was at its own moment in the frame (a straight
 * interpolation from last frame's boat position) and given the age it
 * would have had, so a hitch spreads the foam along the track instead of
 * stacking it into one bright blob.
 */
export const updateWake = (
  state: WakeState,
  boatWorldX: number,
  boatWorldZ: number,
  boatHeadingRadians: number,
  isMoving: boolean,
  dt: number,
  opts: WakeSpeedOptions = {},
): void => {
  const d = dt > 0 ? dt : 0;
  const intensity = clamp01(opts.intensity ?? 1);
  ageAll(state, d);
  const prevX = state.lastBoatX;
  const prevZ = state.lastBoatZ;
  const travel = Number.isFinite(prevX) ? Math.hypot(boatWorldX - prevX, boatWorldZ - prevZ) : 0;
  // #1190 FR4 — a jump bigger than the interpolation threshold is a
  // teleport (snap, loop wrap, Reset, direction change, BLE rebase). Clear
  // every live particle so there is no smear from the old position to the
  // new one. The CPU twin of the GPU pool: ages past lifetime so the
  // vertex shader's `dead` branch collapses them.
  if (Number.isFinite(prevX) && travel > WAKE_MAX_INTERPOLATION_METRES) {
    clearWake(state);
  }
  state.lastBoatX = boatWorldX;
  state.lastBoatZ = boatWorldZ;
  // #1166 — at rest (intensity 0) the emission clock stands still: no
  // spawns, and the next one is not owed when the boat moves off.
  if (!isMoving || !(intensity > 0)) return;
  const size = wakeSpread(intensity);
  const strength = wakeStrength(intensity);
  const bowWave = opts.bowWave === true;
  const interpolate = Number.isFinite(prevX) && travel <= WAKE_MAX_INTERPOLATION_METRES;
  const fromX = interpolate ? prevX : boatWorldX;
  const fromZ = interpolate ? prevZ : boatWorldZ;

  // Local-space stern offset: along -Z in boat local, with ±X for port/
  // starboard. World-rotate by the boat's Y heading (same convention as
  // `mat4FromRotationY` — `angle = atan2(tangent.x, tangent.z)`).
  const sinH = Math.sin(boatHeadingRadians);
  const cosH = Math.cos(boatHeadingRadians);
  const sternDx = WAKE_STERN_OFFSET_METRES * sinH;
  const sternDz = WAKE_STERN_OFFSET_METRES * cosH;
  const sideDx = state.halfWidthMetres * cosH;
  const sideDz = -state.halfWidthMetres * sinH;
  const bowDx = WAKE_BOW_OFFSET_METRES * sinH;
  const bowDz = WAKE_BOW_OFFSET_METRES * cosH;
  const bowSideDx = WAKE_BOW_HALF_WIDTH_METRES * cosH;
  const bowSideDz = -WAKE_BOW_HALF_WIDTH_METRES * sinH;

  // #1166 — the emission clock advances `d × intensity` this frame, so
  // the spawn rate is `intensity / spawnInterval` pairs per second: zero
  // at rest, full at 2:00 pace, linear (no step) in between. Spawn k falls
  // at clock time `e`, which is real time `e / intensity` into the frame;
  // it is `d - that` old by now.
  const clockD = d * intensity;
  let e = state.secondsUntilNextSpawn;
  while (e <= clockD) {
    const t = e / intensity;
    const age = d - t;
    // A spawn that would already be dead is only a clock tick.
    if (age < state.lifetimeSec) {
      const f = d > 0 ? t / d : 1;
      const boatX = fromX + (boatWorldX - fromX) * f;
      const boatZ = fromZ + (boatWorldZ - fromZ) * f;
      const sternX = boatX + sternDx;
      const sternZ = boatZ + sternDz;
      spawnOne(state, sternX + sideDx, sternZ + sideDz, age, size, strength);
      spawnOne(state, sternX - sideDx, sternZ - sideDz, age, size, strength);
      if (bowWave) {
        const bowX = boatX + bowDx;
        const bowZ = boatZ + bowDz;
        spawnOne(state, bowX + bowSideDx, bowZ + bowSideDz, age, size, strength);
        spawnOne(state, bowX - bowSideDx, bowZ - bowSideDz, age, size, strength);
      }
    }
    e += state.spawnIntervalSec;
  }
  state.secondsUntilNextSpawn = e - clockD;
};

/**
 * #1190 FR4 — collapse every live particle to dead so no frame carries
 * foam across a snap. Zeroing lifetime makes the vertex shader take its
 * `dead` branch (radius 0), and the next spawn overwrites the slot.
 */
export const clearWake = (state: WakeState): void => {
  const stride = WAKE_FLOATS_PER_PARTICLE;
  const pool = state.pool;
  for (let i = 0; i < state.size; i += 1) {
    const base = i * stride;
    pool[base + 4] = 0; // lifetime
    pool[base + 3] = 0; // age
  }
};

/**
 * How many particles are currently alive (age < lifetime). O(size), used
 * by the GPU pass to shrink the instanced draw and by the tests to
 * check lifecycle.
 */
export const activeWakeCount = (state: WakeState): number => {
  let n = 0;
  const stride = WAKE_FLOATS_PER_PARTICLE;
  for (let i = 0; i < state.size; i += 1) {
    const base = i * stride;
    const lifetime = state.pool[base + 4];
    if (lifetime! <= 0) continue;
    if (state.pool[base + 3]! < lifetime!) n += 1;
  }
  return n;
};
