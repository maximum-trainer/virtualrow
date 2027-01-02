/**
 * `house-dormers` (docs/graphics-roadmap.md) — the three-storey house with
 * a hip or gable roof had one bare roof everywhere (the mansard ones carry
 * lucarnes). A share of those still plain after `oriel-fronts`,
 * `house-crossgables` and `house-balconies` now draw `<id>-dormers`
 * (scripts/scenery_kit/tier_d_osm.py): two dormers on the street side of the
 * roof over the middle bays. A building picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit models with a `-dormers` sibling. */
export const HOUSE_DORMER_BASES: ReadonlySet<string> = new Set([
  'd-osm-residential-medium',
  'd-osm-residential-medium-gable',
  // `storey-fit`'s two-storey houses.
  'd-osm-residential-medium-low',
  'd-osm-residential-medium-gable-low',
]);

/** The share of those that take it. */
// `variant-balance` (2026-12-28): the block's variants apply one after the
// other, each to those still plain, so these rise down the chain (oriel,
// cross-gable, balconies, dormers, shop) and each ends near a sixth.
export const HOUSE_DORMER_SHARE = 0.33;

/** The model a building of `id` draws with in place of `assetId`. */
export const houseDormerId = (assetId: string, id: number): string =>
  HOUSE_DORMER_BASES.has(assetId) && (hashBuildingId(id ^ 0x2d71e4a3) % 1000) / 1000 < HOUSE_DORMER_SHARE ? `${assetId}-dormers` : assetId;
