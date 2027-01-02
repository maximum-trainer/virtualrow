/**
 * `mansard-towers` (docs/graphics-roadmap.md) — the two-storey mansard house
 * took fewer variants than the gable (no dormers, framing or deckers) and
 * became Boston's commonest building. A fifth now draw `<id>-tower` first
 * (scripts/scenery_kit/tier_d_osm.py): the Second Empire house, its central
 * pavilion rising through the roof under a taller mansard cap of its own.
 * A building picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit model with a `-tower` sibling. */
export const MANSARD_TOWER_BASE = 'd-osm-residential-medium-mansard-low';

/**
 * The share of those that take it. First in a chain of four more variants,
 * a third made it the commonest model itself (34 of 1,337 on Boston).
 */
export const MANSARD_TOWER_SHARE = 0.2;

/** The model a building of `id` draws with in place of `assetId`. */
export const mansardTowerId = (assetId: string, id: number): string =>
  assetId === MANSARD_TOWER_BASE && (hashBuildingId(id ^ 0x5a17e3c9) % 1000) / 1000 < MANSARD_TOWER_SHARE ? `${assetId}-tower` : assetId;
