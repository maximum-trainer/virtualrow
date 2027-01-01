/**
 * Oar-blade splash particles (#571 slice: oar-blade splash / puddle at
 * catch/finish, reworked by #722 VP-04). Pairs with the hull wake pass —
 * the wake lays down a continuous foam trail behind the stern; this fires
 * a short burst at each blade tip whenever the stroke phase crosses the
 * catch (phase 0) or finish (phase 0.5) boundary.
 *
 * Each blade burst is a few small drops thrown in a low arc (FR4) plus one
 * flat ring spreading on the water. Drops are back in the water before
 * their lifetime ends, and the shader hides them once they land, so
 * nothing hangs in mid-air.
 *
 * Pool layout per particle (12 floats = three `vec4<f32>` reads in WGSL):
 *   [0..3]   x, y, z, age
 *   [4..7]   lifetime, size, vx, vz (vy comes from the shader-side arc,
 *            `oarSplashDropHeight`, so it isn't stored)
 *   [8..11]  kind (drop / ring / drip / wash), seed, launch speed up (0: the default), _pad
 */

import { bladeHeightMeters } from '../plan/oarBlade';
import { WATER_SURFACE_Y } from '../plan/waterStrip';

export const OAR_SPLASH_FLOATS_PER_PARTICLE = 12;
export const OAR_SPLASH_POOL_SIZE_DEFAULT = 128;
/** FR4: a splash is gone within 0.45 s. */
export const OAR_SPLASH_LIFETIME_SEC = 0.4;
export const OAR_SPLASH_DROPS_PER_BLADE = 4;
/** Drops plus the one ring, per blade per burst. */
export const OAR_SPLASH_BURST_SIZE = OAR_SPLASH_DROPS_PER_BLADE + 1;
export const OAR_SPLASH_LATERAL_OFFSET_METRES = 2.4; // blade tip offset from hull centreline
export const OAR_SPLASH_HEIGHT_METRES = -0.05; // where a drop leaves the water

export const OAR_SPLASH_KIND_DROP = 0;
export const OAR_SPLASH_KIND_RING = 1;
/** #1165: recovery drip. Falls straight down from the blade tip under
 *  gravity (no initial upward kick) and hides once it reaches the water. */
export const OAR_SPLASH_KIND_DRIP = 2;

/** #1165: lifetime of a single recovery drip. A bead falls the 0.12 m of
 *  blade clearance in ~0.16 s and is hidden there; this is the headroom. */
export const OAR_DRIP_LIFETIME_SEC = 0.25;
/** #1165: one emission every 0.04 s during the recovery (25 Hz). The first
 *  cut emitted every 0.08 s — two beads in the air per blade, which the
 *  laptop GPU check (12-11) could not see as a trail. */
export const OAR_DRIP_INTERVAL_SEC = 0.04;
/** #1165: beads per blade per emission, spread along the spoon. */
export const OAR_DRIPS_PER_BLADE = 2;
/** #1165: how far a bead may leave from the spoon centre (half the 0.46 m
 *  spoon length, so it comes off the blade rather than the air beside it). */
export const OAR_DRIP_SPREAD_METRES = 0.2;
/** #1165: bead radius. Inside the FR4 splash-drop range (0.06–0.14 m). */
export const OAR_DRIP_SIZE_METRES = 0.07;
/** #1165: vertical stretch of the bead billboard so it reads as a falling
 *  streak (mirror: DRIP_STREAK). Size × streak stays under the drop cap. */
export const OAR_DRIP_STREAK = 1.8;
/** #1165: drip peak opacity (mirror: DRIP_PEAK_ALPHA). Splash drops use 0.5
 *  with a squared falloff; a lone bead needs a fuller core to be seen. */
export const OAR_DRIP_PEAK_ALPHA = 0.85;

/** FR4: drop radius cap (the issue's 0.3 m ceiling, with headroom). */
export const OAR_SPLASH_DROP_MAX_SIZE_METRES = 0.14;
const OAR_SPLASH_DROP_MIN_SIZE_METRES = 0.06;
/** FR4 low arc: launch speed. 1.4 m/s tops out ~0.1 m above the blade. */
export const OAR_SPLASH_DROP_INITIAL_UP_MPS = 1.4;
const GRAVITY_MPS2 = 9.8;

/** FR4: the ring lies flat just above the water and spreads to 0.3 m. */
export const OAR_SPLASH_RING_Y = WATER_SURFACE_Y + 0.025;
export const OAR_SPLASH_RING_START_RADIUS_METRES = 0.08;
export const OAR_SPLASH_RING_END_RADIUS_METRES = 0.3;

/** Height of a drop above its launch point `age` seconds after the catch;
 *  mirrors the arc in `oarSplashParticles.wgsl`. */
export const oarSplashDropHeight = (age: number): number =>
  OAR_SPLASH_DROP_INITIAL_UP_MPS * age - 0.5 * GRAVITY_MPS2 * age * age;

export interface OarSplashState {
  readonly pool: Float32Array;
  readonly size: number;
  readonly lifetimeSec: number;
  cursor: number;
  /** Last observed stroke phase in [0, 1); used to detect catch (0) and
   *  finish (0.5) crossings between frames. */
  lastPhase: number;
  spawnCount: number;
  /** #1165: seconds accumulated towards the next recovery drip emission.
   *  One counter covers both blades — they emit together. */
  dripAccumSec: number;
  /** `oar-water` — seconds towards the next patch of wash off the working blades. */
  washAccumSec: number;
  /** `oar-water` — where the spoons were last frame, so a slow frame lays its wash along their path. */
  readonly lastTips: OarDripTips;
  /**
   * #1146 FR5 — the water state's spray multiplier on drops per burst. 1 is
   * Flat (today's spray); chop throws more water off the blades.
   */
  sprayScale: number;
}

export const createOarSplashState = (
  size = OAR_SPLASH_POOL_SIZE_DEFAULT,
  lifetimeSec = OAR_SPLASH_LIFETIME_SEC,
): OarSplashState => ({
  pool: new Float32Array(size * OAR_SPLASH_FLOATS_PER_PARTICLE),
  size,
  lifetimeSec,
  cursor: 0,
  lastPhase: 0,
  spawnCount: 0,
  dripAccumSec: 0,
  washAccumSec: 0,
  lastTips: { portX: 0, portZ: 0, stbdX: 0, stbdZ: 0 },
  sprayScale: 1,
});

/** #1146 FR5 — drops one blade throws at a catch or finish, for a spray scale. */
export const dropsPerBurst = (sprayScale: number): number =>
  Math.max(1, Math.round(OAR_SPLASH_DROPS_PER_BLADE * (Number.isFinite(sprayScale) && sprayScale > 0 ? sprayScale : 1)));

const ageAll = (state: OarSplashState, dt: number): void => {
  const d = dt > 0 ? dt : 0;
  const stride = OAR_SPLASH_FLOATS_PER_PARTICLE;
  const pool = state.pool;
  for (let i = 0; i < state.size; i += 1) {
    const base = i * stride;
    if (pool[base + 4]! <= 0) continue;
    pool[base + 3]! += d;
  }
};

const spawnOne = (
  state: OarSplashState,
  kind: number,
  x: number,
  y: number,
  z: number,
  size: number,
  vx: number,
  vz: number,
  lifetime = state.lifetimeSec,
  up = 0,
): void => {
  const base = state.cursor * OAR_SPLASH_FLOATS_PER_PARTICLE;
  state.pool[base + 0] = x;
  state.pool[base + 1] = y;
  state.pool[base + 2] = z;
  state.pool[base + 3] = 0;
  state.pool[base + 4] = lifetime;
  state.pool[base + 5] = size;
  state.pool[base + 6] = vx;
  state.pool[base + 7] = vz;
  state.pool[base + 8] = kind;
  state.pool[base + 9] = (state.spawnCount * 0.618034) % 1;
  state.pool[base + 10] = up;
  state.pool[base + 11] = 0;
  state.cursor = (state.cursor + 1) % state.size;
  state.spawnCount += 1;
};

/** True when `prev → curr` crosses the given threshold inside [0, 1). */
const crossedBoundary = (prev: number, curr: number, boundary: number): boolean => {
  // Normal case: forward step across boundary.
  if (prev < boundary && curr >= boundary) return true;
  // Wrap case: prev was > curr (crossed 1→0), check whether boundary
  // sits in the wrap. The boundary we care about either lies in
  // (prev, 1] or in [0, curr]. For 0-boundary any wrap counts.
  if (curr < prev) {
    if (boundary === 0) return true;
    if (boundary > prev || boundary <= curr) return true;
  }
  return false;
};

/**
 * Deterministic hash-driven jitter so adjacent bursts don't collapse
 * into the same stamp. Seeds should include the spawn count so each
 * particle gets its own direction.
 */
const jitter = (seed: number): number => {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s); // [0, 1)
};

const burstAt = (
  state: OarSplashState,
  centreX: number,
  centreZ: number,
  perp: { x: number; z: number },
): void => {
  const drops = dropsPerBurst(state.sprayScale);
  for (let i = 0; i < drops; i += 1) {
    // Spread drops in a tight patch around the blade tip.
    const seed = state.spawnCount + i * 0.37;
    const x = centreX + (jitter(seed) - 0.5) * 0.3;
    const z = centreZ + (jitter(seed + 1) - 0.5) * 0.3;
    // Lateral velocity: outward from the blade centre, so the spray
    // reads as water flicked sideways rather than drifting straight back.
    const vMag = 0.3 + jitter(seed + 2) * 0.4;
    const vx = perp.x * vMag + (jitter(seed + 3) - 0.5) * 0.3;
    const vz = perp.z * vMag + (jitter(seed + 4) - 0.5) * 0.3;
    const size =
      OAR_SPLASH_DROP_MIN_SIZE_METRES +
      jitter(seed + 5) * (OAR_SPLASH_DROP_MAX_SIZE_METRES - OAR_SPLASH_DROP_MIN_SIZE_METRES);
    spawnOne(state, OAR_SPLASH_KIND_DROP, x, OAR_SPLASH_HEIGHT_METRES, z, size, vx, vz);
  }
  spawnOne(state, OAR_SPLASH_KIND_RING, centreX, OAR_SPLASH_RING_Y, centreZ, 1, 0, 0);
};

/**
 * Run one frame of the oar-splash sim. Catches both the catch
 * (phase ≈ 0) and the finish (phase ≈ 0.5) via phase-crossing
 * detection, then drops one burst per blade. `isPlaying = false`
 * ages the pool without spawning (the puddle trailing behind the hull
 * dies down when the rower stops).
 */
export const updateOarSplash = (
  state: OarSplashState,
  boatWorldX: number,
  boatWorldZ: number,
  boatHeadingRadians: number,
  strokePhase: number,
  isPlaying: boolean,
  dt: number,
): void => {
  ageAll(state, dt);
  if (!isPlaying) {
    state.lastPhase = strokePhase;
    return;
  }
  const sinH = Math.sin(boatHeadingRadians);
  const cosH = Math.cos(boatHeadingRadians);
  // Local-X in world space (starboard direction after the heading yaw).
  const starboardX = cosH;
  const starboardZ = -sinH;
  const atCatch = crossedBoundary(state.lastPhase, strokePhase, 0);
  const atFinish = crossedBoundary(state.lastPhase, strokePhase, 0.5);
  if (atCatch || atFinish) {
    const port = { x: -starboardX, z: -starboardZ };
    const stbd = { x: starboardX, z: starboardZ };
    const portBladeX = boatWorldX - starboardX * OAR_SPLASH_LATERAL_OFFSET_METRES;
    const portBladeZ = boatWorldZ - starboardZ * OAR_SPLASH_LATERAL_OFFSET_METRES;
    const stbdBladeX = boatWorldX + starboardX * OAR_SPLASH_LATERAL_OFFSET_METRES;
    const stbdBladeZ = boatWorldZ + starboardZ * OAR_SPLASH_LATERAL_OFFSET_METRES;
    burstAt(state, portBladeX, portBladeZ, port);
    burstAt(state, stbdBladeX, stbdBladeZ, stbd);
  }
  state.lastPhase = strokePhase;
};

/** #1165 — the two spoon centres in world space (x, z), from the oar sweep. */
export interface OarDripTips {
  portX: number;
  portZ: number;
  stbdX: number;
  stbdZ: number;
}

const GRAVITY_DRIP_MPS2 = 9.8;

/**
 * #1165 — one recovery drip at a world-space spoon. Beads go straight down
 * under gravity from the blade's current height; left behind in world space
 * as the boat runs on, they trail aft of the blade. The shader hides each
 * once it reaches the water.
 */
const spawnDrip = (
  state: OarSplashState,
  centreX: number,
  centreZ: number,
  launchY: number,
): void => {
  const seed = state.spawnCount * 0.37;
  // Scatter within a disc of OAR_DRIP_SPREAD_METRES over the spoon.
  const r = Math.sqrt(jitter(seed)) * OAR_DRIP_SPREAD_METRES * 0.999;
  const a = jitter(seed + 1) * Math.PI * 2;
  const base = state.cursor * OAR_SPLASH_FLOATS_PER_PARTICLE;
  state.pool[base + 0] = centreX + Math.cos(a) * r;
  state.pool[base + 1] = launchY;
  state.pool[base + 2] = centreZ + Math.sin(a) * r;
  state.pool[base + 3] = 0;
  state.pool[base + 4] = OAR_DRIP_LIFETIME_SEC;
  state.pool[base + 5] = OAR_DRIP_SIZE_METRES * (0.8 + 0.4 * jitter(seed + 2));
  state.pool[base + 6] = 0; // no lateral drift
  state.pool[base + 7] = 0;
  state.pool[base + 8] = OAR_SPLASH_KIND_DRIP;
  state.pool[base + 9] = (state.spawnCount * 0.618034) % 1;
  state.pool[base + 10] = 0;
  state.pool[base + 11] = 0;
  state.cursor = (state.cursor + 1) % state.size;
  state.spawnCount += 1;
};

/**
 * #1165 — emit recovery drips from each spoon while the blade is out of the
 * water (`warpedPhase` in (0.5, 1)) and the boat is being rowed
 * (`strokeAmp > 0`). The shared pool is already aged by `updateOarSplash`,
 * so this call only spawns.
 *
 * Gated by caller: pass `enabled = false` on tier basic / low to skip
 * emission entirely (the AC requires no drips below medium).
 */
export const updateOarDrips = (
  state: OarSplashState,
  tips: OarDripTips,
  warpedPhase: number,
  strokeAmp: number,
  enabled: boolean,
  dt: number,
  height = bladeHeightMeters(warpedPhase),
): void => {
  if (!enabled || strokeAmp <= 0 || !(dt > 0)) {
    state.dripAccumSec = 0;
    return;
  }
  const p = warpedPhase - Math.floor(warpedPhase);
  // AC: only during recovery (warpedPhase > 0.5). bladeHeightMeters is
  // negative on the drive (blade buried), so this also filters that case.
  if (p <= 0.5) {
    state.dripAccumSec = 0;
    return;
  }
  // Only drip while the blade is actually above water — the extraction
  // ramp and the drop-in before the catch both cross through zero.
  if (height <= 0) {
    state.dripAccumSec = 0;
    return;
  }
  state.dripAccumSec += dt;
  const launchY = WATER_SURFACE_Y + height;
  while (state.dripAccumSec >= OAR_DRIP_INTERVAL_SEC) {
    state.dripAccumSec -= OAR_DRIP_INTERVAL_SEC;
    for (let i = 0; i < OAR_DRIPS_PER_BLADE; i += 1) {
      spawnDrip(state, tips.portX, tips.portZ, launchY);
      spawnDrip(state, tips.stbdX, tips.stbdZ, launchY);
    }
  }
};

/** #1165 — drips still above the water (the shader draws exactly these). */
export const airborneOarDripCount = (state: OarSplashState): number => {
  let n = 0;
  const stride = OAR_SPLASH_FLOATS_PER_PARTICLE;
  const pool = state.pool;
  for (let i = 0; i < state.size; i += 1) {
    const base = i * stride;
    const life = pool[base + 4];
    if (life! <= 0 || pool[base + 8] !== OAR_SPLASH_KIND_DRIP) continue;
    const age = pool[base + 3];
    if (age! >= life!) continue;
    const y = pool[base + 1]! - 0.5 * GRAVITY_DRIP_MPS2 * age! * age!;
    if (y > WATER_SURFACE_Y) n += 1;
  }
  return n;
};

/** #1165 test seam — retire every drip, leaving splashes and rings alone. */
export const clearOarDrips = (state: OarSplashState): void => {
  const stride = OAR_SPLASH_FLOATS_PER_PARTICLE;
  for (let i = 0; i < state.size; i += 1) {
    const base = i * stride;
    if (state.pool[base + 8] === OAR_SPLASH_KIND_DRIP) state.pool[base + 4] = 0;
  }
};

export const activeOarSplashCount = (state: OarSplashState): number => {
  let n = 0;
  const stride = OAR_SPLASH_FLOATS_PER_PARTICLE;
  for (let i = 0; i < state.size; i += 1) {
    const base = i * stride;
    if (state.pool[base + 4]! <= 0) continue;
    if (state.pool[base + 3]! < state.pool[base + 4]!) n += 1;
  }
  return n;
};

// --- `oar-water`: what the blades do to the water ----------------------------
//
// The first splash is four 6-14 cm blobs and a ring abeam of the hull, the same
// at both ends of the stroke. A blade throws small drops: up and toward the bow
// as it goes in, fewer and lower toward the stern as it comes out. In between
// it drags a patch of broken water along behind it, which is what shows from a
// chase camera that the oar is working at all.

/** A soft flat patch of aerated water left behind the blade. */
export const OAR_SPLASH_KIND_WASH = 3;
export const BLADE_WASH_INTERVAL_SEC = 0.045;
export const BLADE_WASH_LIFETIME_SEC = 0.9;
export const BLADE_WASH_RADIUS_METRES = 0.2;
export const BLADE_ENTRY_DROPS = 9;
export const BLADE_EXIT_DROPS = 5;
/** Drops of 1 to 4 cm: seen as spray, not as balls. */
export const BLADE_DROP_MIN_SIZE_METRES = 0.012;
export const BLADE_DROP_MAX_SIZE_METRES = 0.038;
/** Of the drive: the wash runs once the blade is covered, and stops before it is drawn out. */
const WASH_FROM = 0.03;
const WASH_TO = 0.46;

const throwDrops = (
  state: OarSplashState,
  x: number,
  z: number,
  out: { readonly x: number; readonly z: number },
  along: { readonly x: number; readonly z: number },
  count: number,
  speed: number,
  up: number,
): void => {
  const drops = Math.max(1, Math.round((count * dropsPerBurst(state.sprayScale)) / OAR_SPLASH_DROPS_PER_BLADE));
  for (let i = 0; i < drops; i += 1) {
    const seed = state.spawnCount * 1.7 + i * 0.37;
    // Along the 48 cm spoon, thrown forward of it and fanning out.
    const place = (jitter(seed) - 0.5) * 0.4;
    const v = speed * (0.4 + 0.9 * jitter(seed + 1));
    const fan = (jitter(seed + 2) - 0.35) * speed * 0.7;
    const launch = up * (0.55 + 0.75 * jitter(seed + 3));
    const size = BLADE_DROP_MIN_SIZE_METRES + jitter(seed + 4) ** 2 * (BLADE_DROP_MAX_SIZE_METRES - BLADE_DROP_MIN_SIZE_METRES);
    // In the air until it is back at the water, and gone then.
    const lifetime = (2 * launch) / GRAVITY_MPS2 + 0.05;
    spawnOne(state, OAR_SPLASH_KIND_DROP, x + out.x * place, WATER_SURFACE_Y, z + out.z * place, size, along.x * v + out.x * fan, along.z * v + out.z * fan, lifetime, launch);
  }
};

/**
 * One frame of the blades in the water, in place of {@link updateOarSplash}:
 * ages the pool, throws the entry and exit drops, and lays the wash.
 * `tips` are the two spoons in the world; `warpedPhase` is the drawn stroke's.
 */
export const updateBladeWater = (
  state: OarSplashState,
  tips: Readonly<OarDripTips>,
  boatHeadingRadians: number,
  warpedPhase: number,
  strokeAmp: number,
  dt: number,
): void => {
  ageAll(state, dt);
  const prev = state.lastPhase;
  state.lastPhase = warpedPhase;
  if (!(strokeAmp > 0)) {
    state.washAccumSec = 0;
    return;
  }
  const bow = { x: Math.sin(boatHeadingRadians), z: Math.cos(boatHeadingRadians) };
  const stern = { x: -bow.x, z: -bow.z };
  // Scull space +x is the rig's left, the port tip: the boat's x axis after its yaw.
  const port = { x: bow.z, z: -bow.x };
  const stbd = { x: -port.x, z: -port.z };
  if (crossedBoundary(prev, warpedPhase, 0)) {
    throwDrops(state, tips.portX, tips.portZ, port, bow, BLADE_ENTRY_DROPS, 0.9, 1.7);
    throwDrops(state, tips.stbdX, tips.stbdZ, stbd, bow, BLADE_ENTRY_DROPS, 0.9, 1.7);
  }
  if (crossedBoundary(prev, warpedPhase, 0.5)) {
    throwDrops(state, tips.portX, tips.portZ, port, stern, BLADE_EXIT_DROPS, 0.6, 1.1);
    throwDrops(state, tips.stbdX, tips.stbdZ, stbd, stern, BLADE_EXIT_DROPS, 0.6, 1.1);
  }
  const from = { ...state.lastTips };
  Object.assign(state.lastTips, tips);
  // Only while the blade was and is in the water: the first frame has no path yet.
  if (prev < WASH_FROM || prev > WASH_TO || warpedPhase < prev || warpedPhase > WASH_TO || !(dt > 0)) {
    state.washAccumSec = 0;
    return;
  }
  state.washAccumSec = Math.min(state.washAccumSec + dt, 0.2);
  while (state.washAccumSec >= BLADE_WASH_INTERVAL_SEC) {
    state.washAccumSec -= BLADE_WASH_INTERVAL_SEC;
    const back = Math.min(1, state.washAccumSec / dt);
    const between = (now: number, then: number): number => now + (then - now) * back;
    for (const [x, z] of [[between(tips.portX, from.portX), between(tips.portZ, from.portZ)], [between(tips.stbdX, from.stbdX), between(tips.stbdZ, from.stbdZ)]] as const) {
      const seed = state.spawnCount * 2.3;
      const size = BLADE_WASH_RADIUS_METRES * (0.7 + 0.6 * jitter(seed)) * Math.min(1, 0.5 + strokeAmp / 2);
      spawnOne(state, OAR_SPLASH_KIND_WASH, x + (jitter(seed + 1) - 0.5) * 0.14, OAR_SPLASH_RING_Y, z + (jitter(seed + 2) - 0.5) * 0.14, size, 0, 0, BLADE_WASH_LIFETIME_SEC);
    }
  }
};
