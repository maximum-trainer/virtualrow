/**
 * `house-shops` (docs/graphics-roadmap.md) — the three-storey block is the
 * commonest building of a European town, and in its streets many keep a
 * shop on the ground floor. A share of the hip, gable and mansard blocks
 * still plain (no bay windows, cross-gable, balconies or dormers) now draw
 * `<id>-shop` (scripts/scenery_kit/tier_d_osm.py): a shopfront each side of
 * the door on a stall riser between pilasters, and a sign band across the
 * front. The pitched seven-storey blocks, a city's perimeter blocks, take
 * shops each side of their entrance the same way. A building, or a
 * repeated row's copy, picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit models with a `-shop` sibling. */
export const HOUSE_SHOP_BASES: ReadonlySet<string> = new Set([
  'd-osm-residential-medium',
  'd-osm-residential-medium-gable',
  'd-osm-residential-medium-mansard',
  // `storey-fit`'s two-storey houses.
  'd-osm-residential-medium-low',
  'd-osm-residential-medium-gable-low',
  'd-osm-residential-medium-mansard-low',
  // The seven-storey perimeter blocks of Prague, Vienna and Hamburg.
  'd-osm-residential-large-hip',
  'd-osm-residential-large-mansard',
]);

/** The share of those that take it. */
// `variant-balance` (2026-12-28): the block's variants apply one after the
// other, each to those still plain, so these rise down the chain (oriel,
// cross-gable, balconies, dormers, shop) and each ends near a sixth.
export const HOUSE_SHOP_SHARE = 0.45;

/** The model a building of `id` draws with in place of `assetId`. */
export const houseShopId = (assetId: string, id: number): string =>
  HOUSE_SHOP_BASES.has(assetId) && (hashBuildingId(id ^ 0x6c3e9b41) % 1000) / 1000 < HOUSE_SHOP_SHARE ? `${assetId}-shop` : assetId;
