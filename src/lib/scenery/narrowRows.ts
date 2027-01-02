/**
 * `narrow-rows` (docs/graphics-roadmap.md) — a row of the 14 m three-storey
 * mansard house stood along Boston's river as double-wide barracks, four
 * windows a floor spread over a frontage that is two or three row houses
 * there (side-on survey, 2026-12-30). In the north-east of North America a
 * row of them now stands as the narrow row house of the South End and Back
 * Bay instead, 7 m, three storeys and a mansard, a stoop to the door, half of
 * them with the swell bowfront (scripts/scenery_kit/tier_d_osm.py): as many as
 * fit along the row at the row's own scale, each its own house. Pure.
 */
import type { TreeClimate } from './treeClimate';
import { hashBuildingId } from './buildingPalette';

/** The row's kit model that stands as narrow row houses. */
export const NARROW_ROW_BASE = 'd-osm-residential-medium-mansard';
/** The narrow row houses: under a mansard or an Italianate cornice, each plain or with the bowfront. */
export const NARROW_ROW_IDS = [
  'd-osm-residential-narrow-mansard',
  'd-osm-residential-narrow-mansard-bow',
  'd-osm-residential-narrow-cornice',
  'd-osm-residential-narrow-cornice-bow',
] as const;
/**
 * The share of rows that stand as row houses: the rest keep the mansard
 * house's own variants (turret, cross-gable, oriels, cornice front), which
 * the row houses, taking every row, had pushed off Boston's course.
 */
export const NARROW_ROW_SHARE = 0.6;
/** Where the row house is the street's (the caller gates the option by it). */
export const NARROW_ROW_CLIMATES: ReadonlySet<TreeClimate> = new Set<TreeClimate>(['na-east']);
/** The most row houses a side. */
export const NARROW_ROW_MAX = 24;

/** How many row houses of authored half-width `halfX` stand along a row of half-length `halfAlong` at scale `scaleY`. */
export const narrowRowCount = (halfAlong: number, halfX: number, scaleY: number): number =>
  Math.min(NARROW_ROW_MAX, Math.max(2, Math.round(halfAlong / (halfX * scaleY))));

/** The row house a building, or a copy of the row, of `id` draws. */
export const narrowRowId = (id: number): string => NARROW_ROW_IDS[hashBuildingId(id ^ 0x3d71b2e9) & 3]!;

/** Whether a row of `id` stands as row houses. */
export const narrowRowTakes = (id: number): boolean => (hashBuildingId(id ^ 0x1f9c0b57) % 1000) / 1000 < NARROW_ROW_SHARE;
