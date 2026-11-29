/**
 * #748 FR3 / FR4 — turning-basin traversal state machine.
 *
 * Maps a monotonically-increasing rowed distance onto a four-phase cycle:
 *
 *   forward route   (length L)
 *   finish basin    (half-arc, length π·R; direction stays +1 through the
 *                    arc because `≥180°` is the fully-swung position per D4-a)
 *   reverse route   (direction = −1)
 *   start basin     (half-arc, direction stays −1 through the arc; flips to
 *                    +1 on exit)
 *
 * Pure. No React, no WebGPU, no engine state — `characterPlacement.ts` reads
 * the result to place the boat and set its yaw sign.
 */
export type BasinTraversalPhase = 'route' | 'finish-basin' | 'reverse-route' | 'start-basin';

export interface BasinTraversal {
  phase: BasinTraversalPhase;
  /** Fraction along the route in [0, 1]. Pinned at 1 during the finish arc,
   *  at 0 during the start arc. Direction sign is separate. */
  routeProgress: number;
  /** +1 forward, −1 reverse. The sign the engine applies to yaw, lateral
   *  offset and curvature roll. */
  direction: 1 | -1;
  /** Radians into the basin arc (0 at entry, π at exit). 0 while on the
   *  route. Used by the engine to position the boat on the disc's rim
   *  during the swing. */
  basinAngle: number;
}

/** Full back-and-forth cycle length: forward route + finish arc + reverse route + start arc. */
export const cycleLengthMetres = (routeLengthM: number, basinRadiusM: number): number =>
  2 * (Math.max(0, routeLengthM) + Math.PI * Math.max(0, basinRadiusM));

export const basinTraversalAt = (
  distanceM: number,
  routeLengthM: number,
  basinRadiusM: number,
): BasinTraversal => {
  const L = routeLengthM;
  const R = basinRadiusM;
  const B = Math.PI * R;
  if (!(L > 0)) {
    return { phase: 'route', routeProgress: 0, direction: 1, basinAngle: 0 };
  }
  const cycle = 2 * (L + B);
  // Clamp a negative distance to the holdBoat semantics (progress 0,
  // forward) — reverse traversal only starts once the boat has rowed.
  if (!(distanceM > 0)) {
    return { phase: 'route', routeProgress: 0, direction: 1, basinAngle: 0 };
  }
  const d = distanceM - Math.floor(distanceM / cycle) * cycle;

  if (d < L) {
    return { phase: 'route', routeProgress: d / L, direction: 1, basinAngle: 0 };
  }
  if (d < L + B) {
    const angle = (d - L) / R;
    return { phase: 'finish-basin', routeProgress: 1, direction: 1, basinAngle: angle };
  }
  if (d < 2 * L + B) {
    const back = d - (L + B);
    return { phase: 'reverse-route', routeProgress: 1 - back / L, direction: -1, basinAngle: 0 };
  }
  const angle = (d - (2 * L + B)) / R;
  return { phase: 'start-basin', routeProgress: 0, direction: -1, basinAngle: angle };
};
