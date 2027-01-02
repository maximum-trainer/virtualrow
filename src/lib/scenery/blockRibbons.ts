/**
 * `block-ribbons` (docs/graphics-roadmap.md) — every flat seven-storey block
 * had the same punched window grid, so a street of them repeated. A share of
 * the plain flat ones left by `block-setbacks` and `block-balconies` draw
 * `<id>-ribbons` (scripts/scenery_kit/tier_d_osm.py): a 1960s slab, a ribbon
 * of glazing on every floor between light concrete spandrels, solid ends, a
 * plant room and lift overrun on the roof. A building picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit models with a `-ribbons` sibling: only the flat base of each. */
export const RIBBON_BASES: ReadonlySet<string> = new Set(['d-osm-residential-large']);

/** The share of those that take it. */
export const RIBBON_SHARE = 0.35;

/** The model a building of `id` draws with in place of `assetId`. */
export const ribbonId = (assetId: string, id: number): string =>
  RIBBON_BASES.has(assetId) && (hashBuildingId(id ^ 0x2b5f71a3) % 1000) / 1000 < RIBBON_SHARE ? `${assetId}-ribbons` : assetId;
