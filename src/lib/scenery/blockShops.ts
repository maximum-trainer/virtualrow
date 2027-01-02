/**
 * `block-shops` (docs/graphics-roadmap.md) — the flat seven-storey block,
 * plain or with balcony stacks (`block-balconies`), had become Prague's
 * commonest model, its ground floor the same windows as every floor above,
 * though a city block keeps shops on its street. A share of those now draw
 * `<id>-shop` (scripts/scenery_kit/tier_d_osm.py): the pitched blocks'
 * shop windows each side of the entrance, between pilasters on a stall
 * riser, under a sign band. A building picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The flat blocks with a `-shop` sibling. */
export const BLOCK_SHOP_BASES: ReadonlySet<string> = new Set(['d-osm-residential-large', 'd-osm-residential-large-balconies']);

/** The share of those that take it. */
export const BLOCK_SHOP_SHARE = 0.4;

/** The model a building of `id` draws with in place of `assetId`. */
export const blockShopId = (assetId: string, id: number): string =>
  BLOCK_SHOP_BASES.has(assetId) && (hashBuildingId(id ^ 0x58a1d3e7) % 1000) / 1000 < BLOCK_SHOP_SHARE ? `${assetId}-shop` : assetId;
