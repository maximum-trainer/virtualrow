/**
 * `house-balconies` (docs/graphics-roadmap.md) — the three-storey block is
 * still the commonest building on the city courses (some 500 of Prague's
 * 1000), and the hip, gable and mansard ones without bay windows or a
 * cross-gable kept one flat front of four bays. A share of those now draw
 * `<id>-balconies` (scripts/scenery_kit/tier_d_osm.py): a balcony on
 * brackets with an iron railing in front of each middle bay on the upper
 * floors, a door behind it. A building picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit models with a `-balconies` sibling. */
export const HOUSE_BALCONY_BASES: ReadonlySet<string> = new Set([
  'd-osm-residential-medium',
  'd-osm-residential-medium-gable',
  'd-osm-residential-medium-mansard',
  // `storey-fit`'s two-storey houses.
  'd-osm-residential-medium-low',
  'd-osm-residential-medium-gable-low',
  'd-osm-residential-medium-mansard-low',
]);

/** The share of those that take it. */
// `variant-balance` (2026-12-28): the block's variants apply one after the
// other, each to those still plain, so these rise down the chain (oriel,
// cross-gable, balconies, dormers, shop) and each ends near a sixth.
export const HOUSE_BALCONY_SHARE = 0.27;

/** The model a building of `id` draws with in place of `assetId`. */
export const houseBalconyId = (assetId: string, id: number): string =>
  HOUSE_BALCONY_BASES.has(assetId) && (hashBuildingId(id ^ 0x3a9f5d27) % 1000) / 1000 < HOUSE_BALCONY_SHARE ? `${assetId}-balconies` : assetId;
