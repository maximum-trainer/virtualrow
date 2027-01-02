/**
 * `triple-deckers` (docs/graphics-roadmap.md) — Boston's two- and
 * three-storey blocks stood as plain boxes, though New England builds its
 * two- and three-family houses as deckers: a stack of open wooden porches
 * across the front, one to a floor, under a porch roof. In the `na-east`
 * climate a share of those still plain draw `<id>-decker`
 * (scripts/scenery_kit/tier_d_osm.py). A building picks by its id hash. Pure.
 */
import type { TreeClimate } from './treeClimate';
import { hashBuildingId } from './buildingPalette';

/** The kit models with a `-decker` sibling: the flat and gabled blocks, three storeys and two. */
export const DECKER_BASES: ReadonlySet<string> = new Set([
  'd-osm-residential-medium',
  'd-osm-residential-medium-gable',
  'd-osm-residential-medium-low',
  'd-osm-residential-medium-gable-low',
]);

/** New England to the Great Lakes. */
export const DECKER_CLIMATES: ReadonlySet<TreeClimate> = new Set<TreeClimate>(['na-east']);

/** The share of those still plain that take it. */
export const DECKER_SHARE = 0.5;

/** The model a building of `id` draws with in place of `assetId`. */
export const deckerId = (assetId: string, id: number): string =>
  DECKER_BASES.has(assetId) && (hashBuildingId(id ^ 0x6a2f9d31) % 1000) / 1000 < DECKER_SHARE ? `${assetId}-decker` : assetId;
