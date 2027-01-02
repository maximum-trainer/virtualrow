/**
 * `roof-gardens` (docs/graphics-roadmap.md) — the set-back block had become
 * one of Prague's commonest models, every terrace bare behind its rail.
 * A share of them now draw `<id>-garden` (scripts/scenery_kit/tier_d_osm.py):
 * shrubs in planters along the terrace rail, green over it from the street,
 * and a timber pergola over half the front terrace, within the block's
 * height so the storeys keep their scale. A building picks by its id hash.
 * Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit models with a `-garden` sibling: the set-back block. */
export const ROOF_GARDEN_BASES: ReadonlySet<string> = new Set(['d-osm-residential-large-setback']);

/** The share of those that take it. */
export const ROOF_GARDEN_SHARE = 0.45;

/** The model a building of `id` draws with in place of `assetId`. */
export const roofGardenId = (assetId: string, id: number): string =>
  ROOF_GARDEN_BASES.has(assetId) && (hashBuildingId(id ^ 0x5e17a3c9) % 1000) / 1000 < ROOF_GARDEN_SHARE ? `${assetId}-garden` : assetId;
