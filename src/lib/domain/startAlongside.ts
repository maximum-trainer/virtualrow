/**
 * #1425 (RR-27) — starting a row alongside another live rower.
 *
 * A row normally starts at the route's start (or its end, reversed). "Start
 * alongside" begins it part-way: 30 m behind the chosen rower, facing the way
 * they row (FR2). The offset is kept as *traversal* metres: how far along the
 * row's own direction of travel the boat already is when the first stroke
 * lands. Metres rowed still start at 0; only the route position moves.
 *
 * A row begun part-way did not cover the course, so it never counts for route
 * records, ghosts, challenges or rankings (FR3, the maintainer 12-15). It is saved and
 * uploaded as an ordinary row.
 */

/** FR2 — how far behind the chosen rower the row begins, m. */
export const START_BEHIND_M = 30;

export type RouteDirection = 1 | -1;

export interface AlongsideStart {
  /** The way to row: the chosen rower's. */
  readonly direction: RouteDirection;
  /** Traversal metres already covered at the start, along `direction`. */
  readonly offsetM: number;
  /** Where the boat sits on the route at the start, m from the route's start. */
  readonly routeM: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/**
 * FR2 — the start for a row alongside a rower at `routeM` heading `dir`, on a
 * route `routeLengthM` long. Behind means against their direction of travel,
 * and the start never leaves the route.
 */
export const startAlongside = (
  rower: { readonly routeM: number; readonly dir?: RouteDirection | undefined },
  routeLengthM: number,
): AlongsideStart => {
  const direction: RouteDirection = rower.dir === -1 ? -1 : 1;
  const L = Number.isFinite(routeLengthM) && routeLengthM > 0 ? routeLengthM : 0;
  const at = Number.isFinite(rower.routeM) ? rower.routeM : 0;
  const routeM = clamp(at - direction * START_BEHIND_M, 0, L);
  return { direction, routeM, offsetM: direction === 1 ? routeM : L - routeM };
};

/** The route position of a row `rowedM` into a start `offsetM` in `direction`. */
export const routePositionOf = (start: { readonly direction: RouteDirection; readonly offsetM: number }, rowedM: number, routeLengthM: number): number =>
  start.direction === 1 ? start.offsetM + rowedM : routeLengthM - start.offsetM - rowedM;

/** FR3 — the metres a part-way row has left to the end of the route. */
export const remainingCourseM = (routeLengthM: number, offsetM: number | undefined): number =>
  Math.max(0, routeLengthM - (offsetM !== undefined && offsetM > 0 ? offsetM : 0));

/**
 * FR3 — whether a saved row counts for route records, ghosts, challenges and
 * rankings: only one that started at the start of the course.
 */
export const countsForRecords = (row: { readonly startOffsetM?: number | undefined }): boolean =>
  !(row.startOffsetM !== undefined && row.startOffsetM > 0);
