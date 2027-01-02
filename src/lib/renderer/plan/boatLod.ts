/**
 * `boat-lod` — how much of a boat to draw, by its distance from the camera.
 *
 * Every boat used to draw the player's own model wherever it was, and cast it
 * into every shadow cascade: seven boats were a third of a city frame's
 * triangles. Now a boat takes the lightest model that still looks the same
 * from where the camera stands, and its shadow always comes from one made for
 * it (`scripts/build-distant-boats.mjs`).
 */

/** The camera's vertical field of view the distances below are for (`BASE_FOV`, camera.ts). */
const BASE_FOV_DEG = 58;

/** The lit models, nearest first. */
export type BoatRung = 'near' | 'mid' | 'far';

/**
 * Where the light model takes over, metres: it lies within 4 mm of the full
 * one, a third of a pixel from here on a 1080-line screen.
 */
export const BOAT_MID_METRES = 25;
/** Where the far one does: within 12 mm, and without fittings under 5 cm. */
export const BOAT_FAR_METRES = 80;

/** The rung for a boat `metres` away through a lens of `fovDeg`: a long lens brings it nearer. Pure. */
export const boatRungAt = (metres: number, fovDeg: number = BASE_FOV_DEG): BoatRung => {
  const seen = metres * (fovDeg / BASE_FOV_DEG);
  if (seen < BOAT_MID_METRES) return 'near';
  return seen < BOAT_FAR_METRES ? 'mid' : 'far';
};

/** One model of a crew's boat for each rung; a rung that did not load is empty. */
export interface BoatRungs<P> {
  readonly near: readonly P[];
  readonly mid: readonly P[];
  readonly far: readonly P[];
}

/** The model to draw at `rung`: its own, or the next heavier one that loaded. Pure. */
export const rungModel = <P>(rungs: BoatRungs<P>, rung: BoatRung): readonly P[] => {
  if (rung === 'far' && rungs.far.length > 0) return rungs.far;
  return rung !== 'near' && rungs.mid.length > 0 ? rungs.mid : rungs.near;
};

/** The longest of a matrix's axes: how much it scales a radius at most. */
const axisScale = (m: ArrayLike<number>, o: number): number => {
  const axis = (k: number): number => Math.hypot(m[o + k] ?? 0, m[o + k + 1] ?? 0, m[o + k + 2] ?? 0);
  return Math.max(axis(0), axis(4), axis(8));
};

/** Whether the sphere of `radius` round an instance's origin reaches inside all six planes. */
const inside = (m: ArrayLike<number>, o: number, radius: number, planes: Float32Array): boolean => {
  const reach = radius * axisScale(m, o);
  const [x, y, z] = [m[o + 12] ?? 0, m[o + 13] ?? 0, m[o + 14] ?? 0];
  for (let p = 0; p < 24; p += 4) {
    const [a, b, c] = [planes[p] ?? 0, planes[p + 1] ?? 0, planes[p + 2] ?? 0];
    if (a * x + b * y + c * z + (planes[p + 3] ?? 0) < -reach * Math.hypot(a, b, c)) return false;
  }
  return true;
};

/**
 * The span of a moving mesh's instances that reaches into a frustum, as one
 * run `[first, count]` in `out`; returns whether there is any. One run, not
 * one for each gap: a far boat drawn out of view costs less than a draw call.
 */
export const spanInside = (
  instances: ArrayLike<number>,
  floatsPerInstance: number,
  count: number,
  radius: number,
  planes: Float32Array,
  out: Uint32Array,
): boolean => {
  let first = 0;
  while (first < count && !inside(instances, first * floatsPerInstance, radius, planes)) first += 1;
  let last = count - 1;
  while (last > first && !inside(instances, last * floatsPerInstance, radius, planes)) last -= 1;
  out[0] = first;
  out[1] = Math.max(0, last - first + 1);
  return first < count;
};

/** Metres from the camera to a boat's middle. */
export const boatDistance = (eye: ArrayLike<number>, at: ArrayLike<number>): number =>
  Math.hypot((at[0] ?? 0) - (eye[0] ?? 0), (at[1] ?? 0) - (eye[1] ?? 0), (at[2] ?? 0) - (eye[2] ?? 0));
