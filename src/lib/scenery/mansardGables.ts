/**
 * `mansard-gables` (docs/graphics-roadmap.md) — counted as the game draws
 * Prague from its landscape bundle, the seven-storey mansard block was the
 * city's commonest building, its shop-fronted form alone one in twenty-five,
 * every one under the same unbroken roof. Now some of the plain and the
 * shop-fronted ones carry the middle three bays of the street front up into
 * a shouldered gable framed by pilasters (`_attic_gable` in
 * scripts/scenery_kit/tier_d_osm.py), the Prague tenement's štít. Picked
 * last, by the building's id. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The mansard blocks that have a gabled model. */
export const MANSARD_GABLE_BASES: ReadonlySet<string> = new Set(['d-osm-residential-large-mansard', 'd-osm-residential-large-mansard-shop']);
/** The share of those that take the gable. */
export const MANSARD_GABLE_SHARE = 0.35;

/** The model a building of `id` draws with in place of `assetId`. */
export const mansardGableId = (assetId: string, id: number): string =>
  MANSARD_GABLE_BASES.has(assetId) && (hashBuildingId(id ^ 0x71a4c2d5) % 1000) / 1000 < MANSARD_GABLE_SHARE ? `${assetId}-gable` : assetId;
