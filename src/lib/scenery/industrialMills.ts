/**
 * `industrial-mills` (docs/graphics-roadmap.md) — the large works had no
 * variant: on Boston's course a dozen of the same steel-clad hall stood in a
 * row by the water, one cladding, one colour, a wall of ribs from the boat.
 * Half of them now draw `-mill`, the five-storey brick mill of the New
 * England rivers (rows of tall windows in every bay, a corbelled cornice, a
 * stair tower under a hipped cap, the boiler-house chimney; scripts/
 * scenery_kit/tier_d_osm.py). A building, or each copy of a row, picks by
 * its id. Pure.
 */
import { hashBuildingId } from './buildingPalette';
import { packKitMaterial } from './buildingMaterials';

/** The kit building with a mill. */
export const MILL_BASE = 'd-osm-industrial-large';
/** The share of those that take it. */
export const MILL_SHARE = 0.5;

/** The model a building of `id` draws with in place of `assetId`. */
export const millId = (assetId: string, id: number): string =>
  assetId === MILL_BASE && (hashBuildingId(id ^ 0x2f6b91d3) % 1000) / 1000 < MILL_SHARE ? `${assetId}-mill` : assetId;

/** The mill's material code: brick, no works cladding over it. `null` for any other model. */
export const millMaterialCode = (variantId: string): number | null =>
  variantId.endsWith('-mill') ? packKitMaterial({ facade: 'brick', roof: 'slate' }) : null;
