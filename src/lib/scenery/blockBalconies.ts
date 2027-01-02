/**
 * `block-balconies` (docs/graphics-roadmap.md) — the flat seven-storey block
 * was one flat window grid up close. A share of the plain flat ones (not
 * those `block-setbacks` stepped back) now draw `<id>-balconies`
 * (scripts/scenery_kit/tier_d_osm.py): two stacks of balconies up each long
 * side, a slab and a solid front on every floor but the ground, with a door
 * behind each. A building picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit models with a `-balconies` sibling: only the flat base of each. */
export const BALCONY_BASES: ReadonlySet<string> = new Set(['d-osm-residential-large']);

/** The share of those that take it. */
export const BALCONY_SHARE = 0.4;

/** The model a building of `id` draws with in place of `assetId`. */
export const balconyId = (assetId: string, id: number): string =>
  BALCONY_BASES.has(assetId) && (hashBuildingId(id ^ 0x6c8e9cf5) % 1000) / 1000 < BALCONY_SHARE ? `${assetId}-balconies` : assetId;
