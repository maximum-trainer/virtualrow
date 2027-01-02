/**
 * `half-timber` (docs/graphics-roadmap.md) — the gabled three-storey block
 * stood in Prague or an English market town in the same plain render or
 * brick, though both build the upper storeys in oak frame. In the
 * continental and oceanic climates a share of those still plain draw
 * `<id>-timber` (scripts/scenery_kit/tier_d_osm.py): the ground floor in
 * the region's wall, the upper storeys in cream infill between dark oak
 * rails, posts, K-braces and a St Andrew's cross. A building picks by its
 * id hash. Pure.
 */
import type { TreeClimate } from './treeClimate';
import { hashBuildingId } from './buildingPalette';
import { packKitMaterial } from './buildingMaterials';

/** The kit models with a `-timber` sibling: the gabled and hipped blocks, three storeys and `storey-fit`'s two. */
export const HALF_TIMBER_BASES: ReadonlySet<string> = new Set([
  'd-osm-residential-medium',
  'd-osm-residential-medium-gable',
  'd-osm-residential-medium-low',
  'd-osm-residential-medium-gable-low',
]);

/** The climates that frame in oak: Germany, Czechia, the Alps; England, northern France. */
export const HALF_TIMBER_CLIMATES: ReadonlySet<TreeClimate> = new Set<TreeClimate>(['continental', 'oceanic']);

/** The share of those still plain that take it. */
export const HALF_TIMBER_SHARE = 0.5;

/** The model a building of `id` draws with in place of `assetId`. */
export const halfTimberId = (assetId: string, id: number): string =>
  HALF_TIMBER_BASES.has(assetId) && (hashBuildingId(id ^ 0x3d91b7c5) % 1000) / 1000 < HALF_TIMBER_SHARE ? `${assetId}-timber` : assetId;

/** The framed house's material code: render infill under tile (no brick between the timbers). `null` for any other model. */
export const halfTimberMaterialCode = (variantId: string): number | null =>
  variantId.endsWith('-timber') ? packKitMaterial({ facade: 'render', roof: 'tile' }) : null;
