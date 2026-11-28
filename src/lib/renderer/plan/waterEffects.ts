/**
 * #894 — the water reacting to the boat and the bank: the CPU twin of the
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
/** FR2 — the foam's reach from the bank, metres. */
export const SHORE_FOAM_METRES = 0.5;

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

export interface WakeTrail {
  /** x, z, time of each point, ring-buffered. */
  points: Float32Array;
  next: number;
  count: number;
}

export const createWakeTrail = (): WakeTrail => ({ points: new Float32Array(WAKE_TRAIL_POINTS * 3), next: 0, count: 0 });

/** Records where the boat is at `time` seconds. */
export const pushWakeSample = (trail: WakeTrail, x: number, z: number, time: number): void => {
  const o = trail.next * 3;
  trail.points[o] = x;
  trail.points[o + 1] = z;
  trail.points[o + 2] = time;
  trail.next = (trail.next + 1) % WAKE_TRAIL_POINTS;
  trail.count = Math.min(WAKE_TRAIL_POINTS, trail.count + 1);
};

/** Writes `x, z, age, live` per point into `out` from `offset`, newest first; `live` is 0 for an empty or expired slot. */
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
    const age = Math.max(0, now - trail.points[slot * 3 + 2]);
    out[o] = trail.points[slot * 3];
    out[o + 1] = trail.points[slot * 3 + 1];
    out[o + 2] = age;
    out[o + 3] = age < WAKE_DECAY_SECONDS ? 1 : 0;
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
fn wakeHeight(d: vec2<f32>, t: f32) -> f32 {
  if (t < 0.0 || t >= WAKE_DECAY_SECONDS) { return 0.0; }
  let k = 1.0 - t / WAKE_DECAY_SECONDS;
  let off = (length(d) - WAKE_RING_SPEED_MPS * t) / WAKE_RING_WIDTH_M;
  return WAKE_AMPLITUDE_M * k * k * exp(-off * off);
}
fn shoreFoam(distance: f32) -> f32 {
  return 1.0 - clamp(distance / SHORE_FOAM_METRES, 0.0, 1.0);
}
`;
