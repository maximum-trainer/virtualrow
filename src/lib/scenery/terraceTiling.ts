/**
 * `terrace-tiling` (docs/graphics-roadmap.md) — a built terrace (three by
 * two houses under one roof, one model) stood alone in its footprint, however
 * big: on Boston's long residential blocks by the river a row of three was
 * drawn four times its width, every door and window with it. Where the row
 * would be stretched past half again its size on an axis, it now stands two
 * or three times along that axis (each copy its own building under
 * `row-variety`), so only the egregious rows pay for more copies. Pure.
 */

/** The stretch on an axis from which the row is tiled. */
export const TILE_FROM = 1.5;
/** The most copies of the row on an axis. */
export const TILE_MAX = 3;

/** How many copies of the built row stand along an axis it would be stretched `scale` times on. */
export const terraceTiles = (scale: number): number =>
  scale > TILE_FROM ? Math.min(TILE_MAX, Math.max(2, Math.round(scale))) : 1;

/**
 * `tiling-reach` — a row on a footprint more than three times its size (a
 * block of terraced houses mapped as one polygon) still stood three copies a
 * side, each drawn two or three times its size, squat and wide-windowed by
 * the water. Up to {@link TILE_REACH_MAX} copies a side now; past
 * {@link TILE_MAX} only round the edge (`perimeterCell`), the courtyard left
 * open as a block of rows leaves it.
 */
export const TILE_REACH_MAX = 8;

/** {@link terraceTiles} with the reach of `tiling-reach`. */
export const terraceTilesReach = (scale: number): number =>
  scale > TILE_FROM ? Math.min(TILE_REACH_MAX, Math.max(2, Math.round(scale))) : 1;
