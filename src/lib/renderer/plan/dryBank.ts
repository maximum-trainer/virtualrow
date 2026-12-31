/**
 * Where a person on the bank can stand: clear of the water the scene draws.
 *
 * A towpath figure stands where the map's path is, past the measured shore.
 * The water the scene draws can reach further than that shore: where two
 * legs of an out-and-back run side by side the strip between them is bridged
 * with water, and a lake polygon draws its own. A path under that water would
 * stand its walkers on the river. Pure.
 */

/** Dry ground a figure needs between it and the water, metres. */
export const FIGURE_SHORE_CLEARANCE_M = 1.5;
/** How far out past the path to look for land, metres; further than that, nobody stands there. */
export const FIGURE_DRY_SEARCH_M = 40;
const STEP_M = 0.5;

/**
 * The first lateral distance at or beyond `from` with `clearance` metres of
 * dry ground on its water side, looking out to `from + search`; null when
 * there is none. `wetAt(o)` says whether the point `o` metres out from the
 * course line is on drawn water.
 */
export const dryBankOffset = (
  wetAt: (offset: number) => boolean,
  from: number,
  clearance = FIGURE_SHORE_CLEARANCE_M,
  search = FIGURE_DRY_SEARCH_M,
): number | null => {
  let dryFrom = from - clearance;
  for (let o = from - clearance; o <= from + search + 1e-9; o += STEP_M) {
    if (wetAt(o)) dryFrom = o + STEP_M;
    else if (o >= from && o - dryFrom >= clearance - 1e-9) return o;
  }
  return null;
};
