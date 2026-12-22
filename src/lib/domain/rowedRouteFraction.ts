/**
 * Where the rower is along the route, as a fraction (0 at the start they set
 * off from, 1 at the far end), for the row screen's map.
 *
 * The same mapping the recorded GPS trace uses (`ActivitySampler.positionAt`):
 * a row begun part-way counts from its start offset; a closed course or a
 * looped row starts again at 0 each lap; a row that turns at the finish
 * (#748) comes back along the route. Points are in rowing order, so a reverse
 * start needs no flip here. Pure and framework-free.
 */
export interface RowedRouteInput {
  /** Metres rowed this session. */
  readonly rowedM: number;
  /** Metres along the route (rowing order) the row began at (#1425). */
  readonly startOffsetM: number;
  /** The route's length, metres. */
  readonly routeM: number;
  /** A closed course, or the loop setting is on: each lap starts again. */
  readonly wrap: boolean;
  /** The boat turns at the finish and rows the route back (#748). */
  readonly turnAround: boolean;
}

const clamp01 = (v: number): number => (v > 0 ? (v < 1 ? v : 1) : 0);

export const rowedRouteFraction = ({ rowedM, startOffsetM, routeM, wrap, turnAround }: RowedRouteInput): number => {
  if (!(routeM > 0)) return 0;
  const along = Math.max(0, rowedM) + Math.max(0, startOffsetM);
  if (turnAround) {
    const period = 2 * routeM;
    const folded = along % period;
    return clamp01((folded <= routeM ? folded : period - folded) / routeM);
  }
  if (wrap) return clamp01((along % routeM) / routeM);
  return clamp01(along / routeM);
};
