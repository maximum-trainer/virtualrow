/**
 * `large-perimeter` (docs/graphics-roadmap.md) — a large block (a slab, a
 * seven-storey city block) stands at most two by two in its footprint
 * (`REPEAT_MAX_LARGE`: twelve copies of one cost 0.45 ms). On a footprint of
 * a city block or a campus (Boston's: 60 to 90 m a side) the copies were
 * stretched four or five times wider than tall, windows and all. Up to four
 * a side now, but only round the edge: the perimeter block, its courtyard
 * open, as such blocks are built — twelve copies at most, none unseen.
 * Six a side since 2026-12-29 (twenty copies at most): at four, the copies
 * round Boston's biggest campus footprints by the water still stood twice
 * as wide as tall.
 */
export const LARGE_PERIMETER_MAX = 6;

/**
 * `small-perimeter` — the same for the smaller repeated kit buildings (shops,
 * three-storey blocks, sheds): past four by three in a footprint they were
 * stretched instead, a 12 m shop drawn 30 m wide. Now up to seven along and
 * five deep, round the edge once the grid outgrows four by three.
 */
export const SMALL_PERIMETER_COUNT = 7;
export const SMALL_PERIMETER_ROWS = 5;
/**
 * `perimeter-reach` — further still: on Boston's two biggest low footprints
 * by the water (a 127 m by 91 m block of three-storey houses, a 69 m by 64 m
 * one of shops) seven by five still stretched every copy twice as deep as
 * tall. Ten along and eight deep, round the edge: 32 copies at most. The
 * large blocks eight a side (28 copies at most): at six, Boston's biggest
 * campus footprint still stood its seven-storey blocks twice as wide as tall.
 */
export const REACH_LARGE_MAX = 8;
export const REACH_PERIMETER_COUNT = 10;
export const REACH_PERIMETER_ROWS = 8;

/** Whether a cell of an `along` x `deep` grid lies on its edge (the courtyard's cells are left out). */
export const perimeterCell = (k: number, r: number, along: number, deep: number): boolean =>
  k === 0 || r === 0 || k === along - 1 || r === deep - 1;
