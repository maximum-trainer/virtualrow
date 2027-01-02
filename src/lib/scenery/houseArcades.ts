/**
 * `house-arcades` (docs/graphics-roadmap.md) — the three-storey block stood
 * on Prague's route in a handful of variants (bay windows, cross-gables,
 * balconies, dormers, shops), each near a sixth, and its plain front of four
 * bays over a door everywhere else. Before any of those, a share now draw
 * `<id>-arcade` (scripts/scenery_kit/tier_d_osm.py): a ground-floor arcade
 * of five piers under a lintel, roofed and paved, as the podloubí of a
 * Bohemian square. A building picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit models with an `-arcade` sibling: the block under each of its roofs. */
export const ARCADE_BASES: ReadonlySet<string> = new Set([
  'd-osm-residential-medium',
  'd-osm-residential-medium-gable',
  'd-osm-residential-medium-mansard',
]);

/** The share of those that take it. */
export const ARCADE_SHARE = 0.15;

/** The model a building of `id` draws with in place of `assetId`. */
export const houseArcadeId = (assetId: string, id: number): string =>
  ARCADE_BASES.has(assetId) && (hashBuildingId(id ^ 0x2be7f051) % 1000) / 1000 < ARCADE_SHARE ? `${assetId}-arcade` : assetId;
