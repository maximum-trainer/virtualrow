/**
 * `iron-balconies` (docs/graphics-roadmap.md) — the pitched seven-storey
 * block, Prague's, Vienna's and Paris's period block, split over bays,
 * shops, turrets and plain, the shop front the largest share. Its street
 * front in those cities as often carries wrought-iron balconies: a long one
 * across the middle bays of the piano nobile, single ones over the windows
 * above. A share of those without bays draw `<id>-ironwork`
 * (scripts/scenery_kit/tier_d_osm.py): stone slabs on corbels behind iron
 * railings. A share of those with bays (the commonest pitched block) take
 * the piano nobile's balcony between their bays and one over the middle
 * higher up. A building picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit models with an `-ironwork` sibling. */
export const IRONWORK_BASES: ReadonlySet<string> = new Set(['d-osm-residential-large-hip', 'd-osm-residential-large-mansard']);

/**
 * The share of those still plain that take it. Before the shops (0.45 of
 * what remains) and the turrets (0.6 after them): bays 25 %, balconies 19 %,
 * shops 25 %, turrets 19 %, plain 12 %, where the shops held 34 %.
 */
export const IRONWORK_SHARE = 0.25;

/** The blocks with bays (`block-oriels`) with an `-ironwork` sibling: the balconies between the bays. */
export const IRONWORK_ORIEL_BASES: ReadonlySet<string> = new Set(['d-osm-residential-large-hip-oriel', 'd-osm-residential-large-mansard-oriel', 'd-osm-residential-large-oriel']);

/** The share of those that take it: bays alone 16 %, bays with balconies 9 % of the pitched block (the flat block with bays, 2026-12-28, too). */
export const IRONWORK_ORIEL_SHARE = 0.35;

const shareFor = (assetId: string): number => (IRONWORK_BASES.has(assetId) ? IRONWORK_SHARE : IRONWORK_ORIEL_BASES.has(assetId) ? IRONWORK_ORIEL_SHARE : 0);

/** The model a building of `id` draws with in place of `assetId`. */
export const ironworkId = (assetId: string, id: number): string =>
  (hashBuildingId(id ^ 0x2c6b9e57) % 1000) / 1000 < shareFor(assetId) ? `${assetId}-ironwork` : assetId;
