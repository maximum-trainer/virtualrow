/**
 * `block-risalit` (docs/graphics-roadmap.md) — the pitched seven-storey
 * block, Prague's and Vienna's perimeter block, still plain after its
 * variants (turret, oriels, ironwork, shops, gable) stood as a flat front of
 * seven equal window columns. The Gründerzeit block more often than not
 * brings its middle forward: a share of those still plain draw
 * `<id>-risalit` (scripts/scenery_kit/tier_d_osm.py), the three middle
 * columns 600 mm proud between quoins, a portal at the foot, a cornice and a
 * pediment rising into the roof. A building picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit models with a `-risalit` sibling. */
export const RISALIT_BASES: ReadonlySet<string> = new Set(['d-osm-residential-large-hip', 'd-osm-residential-large-mansard']);

/** The share of those still plain that take it. */
export const RISALIT_SHARE = 0.5;

/** The model a building of `id` draws with in place of `assetId`. */
export const risalitId = (assetId: string, id: number): string =>
  RISALIT_BASES.has(assetId) && (hashBuildingId(id ^ 0x2b7e1516) % 1000) / 1000 < RISALIT_SHARE ? `${assetId}-risalit` : assetId;
