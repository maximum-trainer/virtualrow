/**
 * `roof-clutter` (docs/graphics-roadmap.md) — what stands on a flat city
 * roof.
 *
 * The flat blocks' roofs were bare decks behind a parapet, the same on every
 * block, and a city seen from the water or a bridge is roofs. Here most flat
 * blocks get one of three small kit pieces on the deck (a plant room, a stair
 * head with a water tank, condensers under an antenna mast), placed off
 * centre and turned by the building's hash, at real size. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The flat blocks with a bare roof deck, and the deck's height in the model (m). */
export const ROOF_DECKS: Readonly<Record<string, number>> = {
  'd-osm-residential-large': 24,
  'd-osm-residential-large-balconies': 24,
  'd-osm-apartments-large': 27,
  'd-osm-apartments-medium': 13.5,
  'd-osm-commercial-large': 27,
  'd-osm-commercial-medium': 13.5,
  'd-osm-commercial-medium-masonry': 13.5,
};

export const ROOF_PLANTS = ['d-osm-roof-plant-a', 'd-osm-roof-plant-b', 'd-osm-roof-plant-c'] as const;

/** Share of eligible roofs with something on them. */
export const ROOF_CLUTTER_SHARE = 0.85;
/** A roof narrower than this along or across (m) stays bare: the pieces are about 9 by 6 m. */
export const ROOF_MIN_HALF_ALONG_M = 6;
export const ROOF_MIN_HALF_ACROSS_M = 4.5;
/** Keep the piece this far (m) from the parapet on each axis. */
const MARGIN_ALONG_M = 5.2;
const MARGIN_ACROSS_M = 3.8;

export interface RoofClutter {
  plant: (typeof ROOF_PLANTS)[number];
  /** Offset from the roof's centre, metres along and across the building. */
  along: number;
  across: number;
  /** Extra turn (radians), 0 or π. */
  turn: number;
  /** Height of the deck above the building's foot (m). */
  lift: number;
}

/**
 * The piece on the roof of the building `id`, drawn from `assetId` with a
 * roof `halfAlong` by `halfAcross` metres and stretched `scaleY` high; null
 * for a pitched or narrow roof, or one of the bare few.
 */
export const roofClutterFor = (assetId: string, id: number, halfAlong: number, halfAcross: number, scaleY: number): RoofClutter | null => {
  const deck = ROOF_DECKS[assetId];
  if (deck === undefined || halfAlong < ROOF_MIN_HALF_ALONG_M || halfAcross < ROOF_MIN_HALF_ACROSS_M) return null;
  const h = hashBuildingId(id ^ 0x5d2a91c7);
  if ((h % 1000) / 1000 >= ROOF_CLUTTER_SHARE) return null;
  const unit = (bits: number): number => ((bits & 0xff) / 0xff) * 2 - 1;
  return {
    plant: ROOF_PLANTS[(h >>> 10) % ROOF_PLANTS.length]!,
    along: unit(h >>> 14) * Math.max(0, halfAlong - MARGIN_ALONG_M),
    across: unit(h >>> 22) * Math.max(0, halfAcross - MARGIN_ACROSS_M),
    turn: ((h >>> 13) & 1) * Math.PI,
    lift: deck * scaleY,
  };
};
