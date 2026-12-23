/**
 * `bank-ashore` — a bank item placed by its own station's measured shore can
 * still stand in the water the route draws: the shore jumps from station to
 * station (a cove, an inlet), and a neighbour's wider water covers it. Rather
 * than drop the item, move it outward, away from the route, until its whole
 * footprint stands on land.
 */

/** How far an item may be moved before it is given up. */
export const ASHORE_MAX_REACH_METRES = 150;
/** The step of the search outward. */
const ASHORE_STEP_METRES = 2;

export interface PushAshoreInput {
  x: number;
  z: number;
  /** Unit direction away from the route. */
  dirX: number;
  dirZ: number;
  /** The item's footprint radius, metres. */
  radius: number;
  inWater: (x: number, z: number) => boolean;
}

/** Where the item stands on land, or null when there is none within reach. */
export const pushAshore = ({ x, z, dirX, dirZ, radius, inWater }: PushAshoreInput): { x: number; z: number } | null => {
  if (!inWater(x, z)) return { x, z };
  for (let t = ASHORE_STEP_METRES; t <= ASHORE_MAX_REACH_METRES; t += ASHORE_STEP_METRES) {
    if (!inWater(x + dirX * t, z + dirZ * t)) {
      // The first dry point is the shore; the item's centre stands its radius
      // further, so its inner face is on the shore, not over the water.
      const s = t + radius;
      return { x: x + dirX * s, z: z + dirZ * s };
    }
  }
  return null;
};
