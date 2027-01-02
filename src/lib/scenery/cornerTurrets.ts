/**
 * `corner-turrets` (docs/graphics-roadmap.md) — the pitched seven-storey
 * block, Prague's and Vienna's perimeter block, stood with its corners
 * square, though the Gründerzeit city crowns many of its corner houses with
 * a turret. A share of those still plain draw `<id>-turret`
 * (scripts/scenery_kit/tier_d_osm.py): an octagonal bay on the front corner
 * from the second floor up past the eave, glazed on every floor, under an
 * eight-sided spire. A building picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit models with a `-turret` sibling. */
export const TURRET_BASES: ReadonlySet<string> = new Set(['d-osm-residential-large-hip', 'd-osm-residential-large-mansard']);

/** The share of those still plain that take it: 0.6, so oriels, shops and turrets split the block about evenly. */
export const TURRET_SHARE = 0.6;

/** The model a building of `id` draws with in place of `assetId`. */
export const turretId = (assetId: string, id: number): string =>
  TURRET_BASES.has(assetId) && (hashBuildingId(id ^ 0x4e8a1d73) % 1000) / 1000 < TURRET_SHARE ? `${assetId}-turret` : assetId;
