/**
 * `low-bow-fronts` (docs/graphics-roadmap.md) — the two-storey house
 * (`storey-fit`) had become Boston's commonest model, the mansard one
 * above all, and took no bays: Boston's South End and Back Bay row houses
 * are bow fronts under a mansard. A share of the two-storey houses now draw
 * `<id>-oriel` (scripts/scenery_kit/tier_d_osm.py): the three-storey
 * block's two bows (`oriel-fronts`), glazed at both floors, up to the eave.
 * A building picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The two-storey houses with an `-oriel` sibling. */
export const LOW_BOW_BASES: ReadonlySet<string> = new Set(['d-osm-residential-medium-low', 'd-osm-residential-medium-gable-low', 'd-osm-residential-medium-mansard-low']);

/** The share of those that take it. */
export const LOW_BOW_SHARE = 0.3;

/** The model a building of `id` draws with in place of `assetId`. */
export const lowBowId = (assetId: string, id: number): string =>
  LOW_BOW_BASES.has(assetId) && (hashBuildingId(id ^ 0x6e2a9c15) % 1000) / 1000 < LOW_BOW_SHARE ? `${assetId}-oriel` : assetId;
