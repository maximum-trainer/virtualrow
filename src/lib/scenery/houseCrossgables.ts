/**
 * `house-crossgables` (docs/graphics-roadmap.md) — the three-storey block,
 * the commonest building on Prague's route, was one front of four bays under
 * an even roof. A share of the gable- and mansard-roofed ones that took no
 * bay windows (`oriel-fronts`) now draw `<id>-cross`
 * (scripts/scenery_kit/tier_d_osm.py): the middle bays carried up through the
 * eave into a street-facing gable with two windows, the Zwerchhaus of Hamburg
 * and Prague, and a balcony across them on the first floor. A building picks
 * by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit models with a `-cross` sibling. */
export const CROSS_BASES: ReadonlySet<string> = new Set(['d-osm-residential-medium-gable', 'd-osm-residential-medium-mansard', 'd-osm-residential-medium']);

/** The share of those that take it. */
// `variant-balance` (2026-12-28): the block's variants apply one after the
// other, each to those still plain, so these rise down the chain (oriel,
// cross-gable, balconies, dormers, shop) and each ends near a sixth.
export const CROSS_SHARE = 0.22;

/** The model a building of `id` draws with in place of `assetId`. */
export const crossGableId = (assetId: string, id: number): string =>
  CROSS_BASES.has(assetId) && (hashBuildingId(id ^ 0x47d1e863) % 1000) / 1000 < CROSS_SHARE ? `${assetId}-cross` : assetId;
