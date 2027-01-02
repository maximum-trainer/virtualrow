/**
 * `oriel-fronts` (docs/graphics-roadmap.md) — the three-storey block, the
 * commonest kit building on the lab's city courses, had one flat four-bay
 * front everywhere. A share of the gabled and mansard ones now stand with two
 * bay windows up the street front (`_oriels` in
 * scripts/scenery_kit/tier_d_osm.py): Boston's bow fronts, the Erker of
 * Prague and Hamburg. A building picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit models with an `-oriel` sibling. */
export const ORIEL_BASES: ReadonlySet<string> = new Set(['d-osm-residential-medium-gable', 'd-osm-residential-medium-mansard', 'd-osm-residential-medium']);

/** The share of those that take it. */
// `variant-balance` (2026-12-28): the block's variants apply one after the
// other, each to those still plain, so these rise down the chain (oriel,
// cross-gable, balconies, dormers, shop) and each ends near a sixth.
export const ORIEL_SHARE = 0.18;

/** The model a building of `id` draws with in place of `assetId`. */
export const orielVariantId = (assetId: string, id: number): string =>
  ORIEL_BASES.has(assetId) && (hashBuildingId(id ^ 0x5b0e7a13) % 1000) / 1000 < ORIEL_SHARE ? `${assetId}-oriel` : assetId;
