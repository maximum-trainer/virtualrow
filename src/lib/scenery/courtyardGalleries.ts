/**
 * `courtyard-galleries` (docs/graphics-roadmap.md) — the town houses and
 * pitched blocks of Prague and Vienna showed the river a back wall of
 * windows, though their courtyard side is the pavlač: an open gallery along
 * the back on every upper floor, on iron brackets behind an iron railing,
 * the flats' doors opening onto it. A share of them get one of two kit
 * pieces, for the three-storey house or the seven-storey block, against the
 * back wall and stretched with the building. Placed like the roof clutter,
 * one piece serves every variant. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The two pieces, and how far the back wall stands behind the model's centre (m). */
export const GALLERY_PIECES = {
  medium: { id: 'd-osm-pavlac-medium', wallHalfDepthM: 5 },
  large: { id: 'd-osm-pavlac-large', wallHalfDepthM: 7 },
} as const;

/** The pitched three-storey house in any of its street-front variants. */
const MEDIUM = /^d-osm-residential-medium(-(gable|mansard))?(-(balconies|filant|dormers|dormers-balconies|shop|oriel|cross|timber|rustic))?$/;
/** The pitched seven-storey block in any of its variants. */
const LARGE = /^d-osm-residential-large-(hip|mansard)(-(oriel|shop|turret|ironwork|oriel-ironwork))?$/;

/** The climates whose towns build them. */
export const GALLERY_CLIMATES: ReadonlySet<string> = new Set(['continental']);

/** The share of those that have one: at 0.4 Prague's chase view drew 164, +6 % triangles. */
export const GALLERY_SHARE = 0.25;

export interface Gallery {
  assetId: string;
  /** Offset across to the back wall (m), toward the model's back. */
  across: number;
  /** The building's own stretch along and up, so the gallery spans its back and meets its floors. */
  scaleX: number;
  scaleY: number;
}

/**
 * The gallery on the back of the building `id`, drawn from `assetId` and
 * stretched `scaleX` along, `scaleZ` across and `scaleY` up; null for another
 * model or one of the bare share.
 */
export const galleryFor = (assetId: string, id: number, scaleX: number, scaleZ: number, scaleY: number): Gallery | null => {
  const piece = MEDIUM.test(assetId) ? GALLERY_PIECES.medium : LARGE.test(assetId) ? GALLERY_PIECES.large : null;
  if (piece === null || (hashBuildingId(id ^ 0x61b3d84f) % 1000) / 1000 >= GALLERY_SHARE) return null;
  return { assetId: piece.id, across: piece.wallHalfDepthM * scaleZ, scaleX, scaleY };
};
