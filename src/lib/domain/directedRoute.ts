/**
 * #1476 FR1 — a reverse start treats the route as reversed end to end.
 *
 * One derivation for every consumer (map, captions, live-rower dots) instead
 * of each flipping `progress` itself. Forward returns its input unchanged, so
 * a forward row stays byte-identical. Pure and framework-free.
 */

export type Direction = 'forward' | 'reverse';

/** The coordinates in rowing order: reversed for a reverse start. */
export const directedCoordinates = <T>(coords: readonly T[], direction: Direction): readonly T[] =>
  direction === 'reverse' ? [...coords].reverse() : coords;

/** A fraction of the route (0 start .. 1 finish) measured from the start the rower set off from. */
export const directedFraction = (fraction: number, direction: Direction): number =>
  direction === 'reverse' ? 1 - fraction : fraction;

/** Places along the route (fraction from the canonical start), in rowing order from the directed start. */
export const directedPlaces = <T extends { readonly fraction: number }>(places: readonly T[], direction: Direction): readonly T[] =>
  direction === 'reverse'
    ? places.map((p) => ({ ...p, fraction: 1 - p.fraction })).sort((a, b) => a.fraction - b.fraction)
    : places;

interface LatLng {
  readonly lat: number;
  readonly lng: number;
}

/** The route with its coordinates and land crossings in rowing order. */
export const directedRoute = <
  R extends { readonly coordinates: readonly LatLng[]; readonly landCrossings?: readonly { readonly from: LatLng; readonly to: LatLng }[] | undefined },
>(
  route: R,
  direction: Direction,
): R => {
  if (direction !== 'reverse') return route;
  const reversed = { ...route, coordinates: directedCoordinates(route.coordinates, 'reverse') };
  return route.landCrossings === undefined
    ? reversed
    : { ...reversed, landCrossings: [...route.landCrossings].reverse().map((c) => ({ from: c.to, to: c.from })) };
};
