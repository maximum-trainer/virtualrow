/**
 * `fire-escapes` (docs/graphics-roadmap.md) — Boston's flat seven-storey
 * brick blocks showed the river a back wall of windows and nothing else,
 * though the cast-iron fire escape is the East Coast block's mark. A share
 * of them get the kit piece `d-osm-fire-escape` against the back wall:
 * landings with railings at each floor from the second up, stairs between
 * them. One piece, placed like the roof clutter, serves every variant of
 * the block. Pure.
 */
import { hashBuildingId } from './buildingPalette';

export const FIRE_ESCAPE_ID = 'd-osm-fire-escape';

/** The flat blocks with a plain back wall to hang one on. */
export const FIRE_ESCAPE_BASES: ReadonlySet<string> = new Set([
  'd-osm-residential-large',
  'd-osm-residential-large-balconies',
  'd-osm-residential-large-ribbons',
  'd-osm-residential-large-oriel',
]);

/** The climates whose towns build them. */
export const FIRE_ESCAPE_CLIMATES: ReadonlySet<string> = new Set(['na-east']);

/** The share of those that have one. */
export const FIRE_ESCAPE_SHARE = 0.6;

/** The piece's half width along the wall (m): its landings are 5.2 m long. */
const HALF_WIDTH_M = 2.6;
/** How far the wall stands inside the footprint's extent (the cornice's overhang), m. */
const WALL_INSET_M = 0.2;

export interface FireEscape {
  /** Offset from the copy's centre along the building (m). */
  along: number;
  /** Offset across to the back wall (m), toward the model's back. */
  across: number;
  /** The block's own height stretch, so the landings meet its floors. */
  scaleY: number;
}

/**
 * The fire escape on the back of the building `id`, drawn from `assetId`
 * with a copy `halfAlong` by `halfAcross` metres stretched `scaleY` high;
 * null for another model, a wall too short, or one of the bare share.
 */
export const fireEscapeFor = (assetId: string, id: number, halfAlong: number, halfAcross: number, scaleY: number): FireEscape | null => {
  if (!FIRE_ESCAPE_BASES.has(assetId) || halfAlong < HALF_WIDTH_M + 1) return null;
  const h = hashBuildingId(id ^ 0x2c7e4b19);
  if ((h % 1000) / 1000 >= FIRE_ESCAPE_SHARE) return null;
  const unit = ((h >>> 12) & 0xff) / 0xff;
  return { along: (unit * 2 - 1) * (halfAlong - HALF_WIDTH_M), across: halfAcross - WALL_INSET_M, scaleY };
};
