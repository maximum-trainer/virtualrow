/**
 * `row-dormers` (docs/graphics-roadmap.md) — the small home's gabled rows
 * were Boston's commonest buildings in the game (the porched three-by-two
 * alone one in twenty), each with the same bare roof. Now some of the gabled
 * rows set a dormer on each house's front slope (`_row_dormer` in
 * scripts/scenery_kit/tier_d_osm.py): a broken roofline, read from the
 * river. Picked before the porch and shutters, by the building's id. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The gabled rows of the small home that have a dormered model. */
const DORMER_ROW = /^d-osm-residential-small-x(2|3|1-d2|2-d2|3-d2)$/;
/** The share of those rows that take dormers. */
export const ROW_DORMER_SHARE = 0.3;
/**
 * `more-dormers` — the share under that flag: from the river a row of the
 * small home's bare gabled roofs still read as one long slab past half the
 * rows (Boston, 2026-12-30), where most of such rows carry a dormer each.
 */
export const MORE_DORMER_SHARE = 0.55;

/** Whether `assetId` is a row with a dormered model. */
export const hasRowDormers = (assetId: string): boolean => DORMER_ROW.test(assetId);

/** The model a row of `assetId` draws with: dormered for a share, by `id`. */
export const rowDormerId = (assetId: string, id: number, share: number = ROW_DORMER_SHARE): string =>
  hasRowDormers(assetId) && (hashBuildingId(id ^ 0x3d9b27e1) % 1000) / 1000 < share ? `${assetId}-dormers` : assetId;

/**
 * `more-dormers` — the model a row of `assetId` draws with under that flag:
 * dormered for `MORE_DORMER_SHARE` of the rows, half of them with the wide
 * shed dormer (`-sheds`), so the dormered rows spread over two models.
 */
export const moreDormerId = (assetId: string, id: number): string => {
  const dormered = rowDormerId(assetId, id, MORE_DORMER_SHARE);
  return dormered !== assetId && (hashBuildingId(id ^ 0x51ed270b) & 1) === 1 ? `${assetId}-sheds` : dormered;
};
