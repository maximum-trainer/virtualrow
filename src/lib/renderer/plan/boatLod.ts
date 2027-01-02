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

/** The square of a matrix's longest axis: how much it scales a radius at most. */
const axisScaleSquared = (m: ArrayLike<number>, o: number): number => {
  let most = 0;
  for (let k = o; k < o + 12; k += 4) {
    const x = m[k]!;
    const y = m[k + 1]!;
    const z = m[k + 2]!;
    most = Math.max(most, x * x + y * y + z * z);
  }
  return most;
};

/**
 * Whether the sphere of `radius` round an instance's origin reaches inside all
 * six planes. Runs for every node of every boat in every view: it makes no
 * arrays and takes no roots (the planes are not unit length, so it compares squares).
 */
const inside = (m: ArrayLike<number>, o: number, radius: number, planes: Float32Array): boolean => {
  const reach = radius * radius * axisScaleSquared(m, o);
  const x = m[o + 12]!;
  const y = m[o + 13]!;
  const z = m[o + 14]!;
  for (let p = 0; p < 24; p += 4) {
    const a = planes[p]!;
    const b = planes[p + 1]!;
    const c = planes[p + 2]!;
    const d = a * x + b * y + c * z + planes[p + 3]!;
    if (d < 0 && d * d > reach * (a * a + b * b + c * c)) return false;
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
