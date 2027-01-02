/**
 * `shop-fronts` (docs/graphics-roadmap.md) — with the homes varied, the small
 * shop's three looks (`shop-variants`: plain, cornice, awning) each held
 * about 2.8 % of Boston's buildings, the commonest models there. A share of
 * every one now draws one of two more fronts (scripts/scenery_kit/tier_d_osm.py):
 * `-twin`, two shopfronts on stall risers with a street door between and two
 * signs, four windows upstairs under a dentil course; `-false-front`, a
 * stepped parapet with a name panel over the shop door. A building picks
 * by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The small shop's looks that may take another front. */
export const SHOP_FRONT_BASES: ReadonlySet<string> = new Set(['d-osm-commercial-small', 'd-osm-commercial-small-cornice', 'd-osm-commercial-small-awning']);

/** The fronts, in equal parts. */
export const SHOP_FRONTS = ['twin', 'false-front'] as const;
export type ShopFront = (typeof SHOP_FRONTS)[number];

/**
 * `regional-architecture` — the fronts outside North America and Australia:
 * the false front is the frontier town's, so the twin takes its share.
 */
export const SHOP_FRONTS_PLAIN: readonly ShopFront[] = ['twin'];

/** The share of those that take one. */
export const SHOP_FRONT_SHARE = 0.4;

/** The model a building of `id` draws with in place of `assetId`, from `fronts` in equal parts. */
export const shopFrontId = (assetId: string, id: number, fronts: readonly ShopFront[] = SHOP_FRONTS): string => {
  if (!SHOP_FRONT_BASES.has(assetId)) return assetId;
  const u = (hashBuildingId(id ^ 0x2d7c4e93) % 1000) / 1000;
  if (u >= SHOP_FRONT_SHARE) return assetId;
  const front = fronts[Math.min(fronts.length - 1, Math.floor((u / SHOP_FRONT_SHARE) * fronts.length))];
  return front === undefined ? assetId : `d-osm-commercial-small-${front}`;
};
