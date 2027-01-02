/**
 * `block-oriels` (docs/graphics-roadmap.md) — the seven-storey block with a
 * pitched roof (hip or mansard, some 150 on Prague's route) had no variant
 * of its front: the flat block's balconies, setbacks and ribbons never
 * reached it. A share of those now draw `<id>-oriel`
 * (scripts/scenery_kit/tier_d_osm.py): two bay windows from over the ground
 * floor to under the eave, the Erker of Prague's and Vienna's period blocks.
 * A building picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit models with an `-oriel` sibling. */
export const BLOCK_ORIEL_BASES: ReadonlySet<string> = new Set(['d-osm-residential-large-hip', 'd-osm-residential-large-mansard', 'd-osm-residential-large']);

/** The share of those that take it. */
// `variant-balance`: with `house-shops` (0.45 of those left) and
// `corner-turrets` (0.6 of what remains) after it, the pitched block splits
// about 25 % oriels, 34 % shops, 25 % turrets, 16 % plain. At a third the
// oriel block was Prague's commonest model (36 of 87).
export const BLOCK_ORIEL_SHARE = 0.25;

/**
 * The flat block's share. Bays come first in the chain, so at the pitched
 * blocks' third they took 40 of Prague's 110 flat blocks and left setbacks,
 * balconies, ribbons and the plain block some 20 each; at a fifth the five
 * forms come out about even.
 */
export const FLAT_ORIEL_SHARE = 0.2;

const shareOf = (assetId: string): number => (assetId === 'd-osm-residential-large' ? FLAT_ORIEL_SHARE : BLOCK_ORIEL_SHARE);

/** The model a building of `id` draws with in place of `assetId`. */
export const blockOrielId = (assetId: string, id: number): string =>
  BLOCK_ORIEL_BASES.has(assetId) && (hashBuildingId(id ^ 0x1f6b3c59) % 1000) / 1000 < shareOf(assetId) ? `${assetId}-oriel` : assetId;
