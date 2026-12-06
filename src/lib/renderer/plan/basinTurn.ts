/**
 * The scull's turn around the basin buoy: a teardrop that leaves the
 * terminus, loops the long way round the buoy and comes back to the
 * terminus heading the other way, so the boat rejoins the route with no
 * jump. Pure; local frame is `forward` along the basin's outward direction
 * and `lateral` across it, both measured from the terminus.
 */

import { BASIN_BUOY_OFFSET_M, BASIN_TURN_RADIUS_M } from './basinFootprint';

export interface BasinTurnPose {
  forward: number;
  lateral: number;
  /** Unit travel direction in the same local frame. */
  dirForward: number;
  dirLateral: number;
}

/** Length of the teardrop for a buoy `offset` metres out, looped at `radius`. */
export const basinTurnLength = (offset: number, radius: number): number => {
  const beta = Math.acos(radius / offset);
  return 2 * Math.sqrt(offset * offset - radius * radius) + radius * (2 * Math.PI - 2 * beta);
};

/** Metres over which the hull's heading eases between the route line and
 *  a leg, so it doesn't snap by the leg's angle at the terminus. */
const HEADING_EASE_M = 4;

const eased = (legF: number, legL: number, routeF: number, t: number): [number, number] => {
  const k = Math.max(0, Math.min(1, t / HEADING_EASE_M));
  const f = routeF + (legF - routeF) * k;
  const l = legL * k;
  const n = Math.hypot(f, l) || 1;
  return [f / n, l / n];
};

export const basinTurnPoseAt = (distance: number, offset: number, radius: number): BasinTurnPose => {
  const leg = Math.sqrt(offset * offset - radius * radius);
  const beta = Math.acos(radius / offset);
  const arc = radius * (2 * Math.PI - 2 * beta);
  const s = Math.max(0, Math.min(2 * leg + arc, distance));
  // Out leg: terminus to the tangent point on the +lateral side.
  if (s <= leg) {
    const df = leg / offset;
    const dl = radius / offset;
    const [ef, el] = eased(df, dl, 1, s);
    return { forward: df * s, lateral: dl * s, dirForward: ef, dirLateral: el };
  }
  // Loop: clockwise round the buoy from angle π−β to β−π.
  if (s <= leg + arc) {
    const phi = Math.PI - beta - (s - leg) / radius;
    return {
      forward: offset + radius * Math.cos(phi),
      lateral: radius * Math.sin(phi),
      dirForward: Math.sin(phi),
      dirLateral: -Math.cos(phi),
    };
  }
  // Back leg: tangent point on the −lateral side to the terminus.
  const t = s - leg - arc;
  const df = -leg / offset;
  const dl = radius / offset;
  const [ef, el] = eased(df, dl, -1, leg - t);
  return {
    forward: leg * (leg / offset) + df * t,
    lateral: -radius * (leg / offset) + dl * t,
    dirForward: ef,
    dirLateral: el,
  };
};

/** Metres the scull rows going round one basin's buoy. */
export const BASIN_TURN_LENGTH_M = basinTurnLength(BASIN_BUOY_OFFSET_M, BASIN_TURN_RADIUS_M);
