/**
 * `house-turrets` (docs/graphics-roadmap.md) — a street of three-storey
 * blocks stood to one even roofline, from the water a band of the same
 * height. Before any other variant, 12 % of the gabled and mansard blocks
 * now draw `<id>-turret` (scripts/scenery_kit/tier_d_osm.py): an
 * eight-sided corner oriel from the first floor up past the eave under a
 * pointed helm, the Eckturm of a Gründerzeit corner. A building picks by its
 * id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit models with a `-turret` sibling. */
export const HOUSE_TURRET_BASES: ReadonlySet<string> = new Set(['d-osm-residential-medium-gable', 'd-osm-residential-medium-mansard']);

/** The share of those that take it. */
export const HOUSE_TURRET_SHARE = 0.12;

/** The model a building of `id` draws with in place of `assetId`. */
export const houseTurretId = (assetId: string, id: number): string =>
  HOUSE_TURRET_BASES.has(assetId) && (hashBuildingId(id ^ 0x4e93b1d7) % 1000) / 1000 < HOUSE_TURRET_SHARE ? `${assetId}-turret` : assetId;
