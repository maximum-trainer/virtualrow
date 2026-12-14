/**
 * #894 — the water responding to the boat and the bank: the CPU twin of the
 * WGSL in `WATER_EFFECTS_WGSL` (generated below from the same constants), so
 * the unit tests measure what the shader draws.
 *
 * FR1 wake: each point the boat passed in the last `WAKE_DECAY_SECONDS`
 * sends out a ring that spreads at `WAKE_RING_SPEED_MPS` and fades to
 * nothing. The water strip is two vertices across, so the wake tilts the
 * fragment normal rather than moving vertices.
 * FR2 shore foam: a ramp from the bank's edge out to `SHORE_FOAM_METRES`.
 */

/** FR1 — seconds a wake ring lives. */
export const WAKE_DECAY_SECONDS = 2;
/** FR1 — the ring's height at its source, metres. */
export const WAKE_AMPLITUDE_M = 0.1;
/** FR1 — how fast a ring spreads, metres per second. */
export const WAKE_RING_SPEED_MPS = 1.6;
/** FR1 — the ring's half-width, metres. */
export const WAKE_RING_WIDTH_M = 0.6;
/** FR1 — trail points the shader sums (newest first). */
export const WAKE_TRAIL_POINTS = 8;
/** FR1 — metres the boat moves between trail points. */
export const WAKE_TRAIL_SPACING_M = 1.5;
/** FR2 — the foam's nominal reach from the bank, metres. #1190 FR5
 *  narrows the band to 0.2–0.6 m and jitters it per-cell so no camera
 *  sees a hard faceted line; the shader multiplies this reach by a
 *  hash-driven 0.4..1.2 before the ramp, so the realised width lies in
 *  that range. */
export const SHORE_FOAM_METRES = 0.5;
/** #1190 FR5 — minimum / maximum per-cell multiplier on {@link SHORE_FOAM_METRES}. */
export const SHORE_FOAM_WIDTH_MIN = 0.4;
export const SHORE_FOAM_WIDTH_MAX = 1.2;

const fade = (t: number): number => {
  const f = 1 - t / WAKE_DECAY_SECONDS;
  return f > 0 ? f * f : 0;
};

/** FR1 — wake height `t` seconds after the boat passed, (dx, dz) metres from where it was. */
export const wakeHeightAt = (dx: number, dz: number, t: number): number => {
  if (t < 0 || t >= WAKE_DECAY_SECONDS) return 0;
  const off = (Math.hypot(dx, dz) - WAKE_RING_SPEED_MPS * t) / WAKE_RING_WIDTH_M;
  return WAKE_AMPLITUDE_M * fade(t) * Math.exp(-off * off);
};

/** FR2 — foam opacity `distance` metres from the nearest bank. */
export const shoreFoamAlpha = (distance: number): number =>
  distance <= 0 ? 1 : distance >= SHORE_FOAM_METRES ? 0 : 1 - distance / SHORE_FOAM_METRES;

/**
 * #1190 FR5 — foam opacity with a per-cell hash `cellJitter` in [0, 1):
 * the band's reach is {@link SHORE_FOAM_METRES} scaled by
 * `mix(SHORE_FOAM_WIDTH_MIN, SHORE_FOAM_WIDTH_MAX, cellJitter)`, and the
 * ramp is smoothstepped so the edge is anti-aliased rather than a hard
 * line. The outer 25 % of the band fades, so a cell with the maximum
 * reach still ends softly.
 */
export const jitteredShoreFoamAlpha = (distance: number, cellJitter: number): number => {
  if (distance <= 0) return 1;
  const j = Math.max(0, Math.min(1, cellJitter));
  const reach = SHORE_FOAM_METRES * (SHORE_FOAM_WIDTH_MIN + (SHORE_FOAM_WIDTH_MAX - SHORE_FOAM_WIDTH_MIN) * j);
  if (distance >= reach) return 0;
  const t = distance / reach;
  // smoothstep(0.75, 1, t) fades the last quarter; 1 - t keeps the rest
  // on a linear falloff so the band's interior stays roughly flat.
  const tail = Math.max(0, Math.min(1, (t - 0.75) / 0.25));
  const soften = tail * tail * (3 - 2 * tail);
  return (1 - t) * (1 - soften);
};

export interface WakeTrail {
  /** x, z, time, strength of each point, ring-buffered. `strength` is the
   *  ring's height multiplier from the boat speed when it was laid (#1166). */
  points: Float32Array;
  next: number;
  count: number;
}

const TRAIL_STRIDE = 4;

export const createWakeTrail = (): WakeTrail => ({ points: new Float32Array(WAKE_TRAIL_POINTS * TRAIL_STRIDE), next: 0, count: 0 });

/**
 * #1190 FR4 — clear every point so the shader draws no rings. The
 * `points` buffer is re-usable in place; `packWakeTrail` with `count = 0`
 * writes zeroed slots with `live = 0`.
 */
export const resetWakeTrail = (trail: WakeTrail): void => {
  trail.next = 0;
  trail.count = 0;
  trail.points.fill(0);
};

/**
 * Records where the boat is at `time` seconds. `strength` (#1166) scales
 * the ring's height: `bowWaveIntensity(speedMps)` at the moment, so a boat
 * at rest lays no ring and a slow one a lower ring. Default 1.
 */
export const pushWakeSample = (trail: WakeTrail, x: number, z: number, time: number, strength = 1): void => {
  const o = trail.next * TRAIL_STRIDE;
  trail.points[o] = x;
  trail.points[o + 1] = z;
  trail.points[o + 2] = time;
  trail.points[o + 3] = Number.isFinite(strength) ? Math.max(0, Math.min(1, strength)) : 0;
  trail.next = (trail.next + 1) % WAKE_TRAIL_POINTS;
  trail.count = Math.min(WAKE_TRAIL_POINTS, trail.count + 1);
};

/**
 * Writes `x, z, age, strength` per point into `out` from `offset`, newest
 * first; `strength` is 0 for an empty or expired slot, else the ring's
 * height multiplier (#1166) — the shader skips a ring with 0.
 */
export const packWakeTrail = (trail: WakeTrail, now: number, out: Float32Array, offset = 0): void => {
  for (let i = 0; i < WAKE_TRAIL_POINTS; i += 1) {
    const o = offset + i * 4;
    if (i >= trail.count) {
      out[o] = 0;
      out[o + 1] = 0;
      out[o + 2] = WAKE_DECAY_SECONDS;
      out[o + 3] = 0;
      continue;
    }
    const slot = ((trail.next - 1 - i) % WAKE_TRAIL_POINTS + WAKE_TRAIL_POINTS) % WAKE_TRAIL_POINTS;
    const p = slot * TRAIL_STRIDE;
    const age = Math.max(0, now - trail.points[p + 2]!);
    out[o] = trail.points[p]!;
    out[o + 1] = trail.points[p + 1]!;
    out[o + 2] = age;
    out[o + 3] = (age < WAKE_DECAY_SECONDS ? trail.points[p + 3] : 0)!;
  }
};

const f = (n: number): string => (Number.isInteger(n) ? `${n}.0` : `${n}`);

/** The shader twin: `wakeHeight` and `shoreFoam` with the constants above. */
export const WATER_EFFECTS_WGSL = /* wgsl */ `
const WAKE_DECAY_SECONDS: f32 = ${f(WAKE_DECAY_SECONDS)};
const WAKE_AMPLITUDE_M: f32 = ${f(WAKE_AMPLITUDE_M)};
const WAKE_RING_SPEED_MPS: f32 = ${f(WAKE_RING_SPEED_MPS)};
const WAKE_RING_WIDTH_M: f32 = ${f(WAKE_RING_WIDTH_M)};
const SHORE_FOAM_METRES: f32 = ${f(SHORE_FOAM_METRES)};
const SHORE_FOAM_WIDTH_MIN: f32 = ${f(SHORE_FOAM_WIDTH_MIN)};
const SHORE_FOAM_WIDTH_MAX: f32 = ${f(SHORE_FOAM_WIDTH_MAX)};
fn wakeHeight(d: vec2<f32>, t: f32) -> f32 {
  if (t < 0.0 || t >= WAKE_DECAY_SECONDS) { return 0.0; }
  let k = 1.0 - t / WAKE_DECAY_SECONDS;
  let off = (length(d) - WAKE_RING_SPEED_MPS * t) / WAKE_RING_WIDTH_M;
  return WAKE_AMPLITUDE_M * k * k * exp(-off * off);
}
fn shoreFoam(distance: f32) -> f32 {
  return 1.0 - clamp(distance / SHORE_FOAM_METRES, 0.0, 1.0);
}
// #1190 FR5 — \`cellJitter\` is a 0..1 hash per world-space cell; the band's
// reach varies in that range and the outer quarter fades, so the edge is
// anti-aliased and broken up rather than a ruled line.
fn jitteredShoreFoam(distance: f32, cellJitter: f32) -> f32 {
  if (distance <= 0.0) { return 1.0; }
  let j = clamp(cellJitter, 0.0, 1.0);
  let reach = SHORE_FOAM_METRES * mix(SHORE_FOAM_WIDTH_MIN, SHORE_FOAM_WIDTH_MAX, j);
  if (distance >= reach) { return 0.0; }
  let t = distance / reach;
  let tail = smoothstep(0.75, 1.0, t);
  return (1.0 - t) * (1.0 - tail);
}
`;
