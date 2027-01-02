/**
 * `rusticated-bases` (docs/graphics-roadmap.md) — the plain three-storey
 * mansard or gabled house was Prague's commonest model, its street front a
 * flat grid of windows. A share of those still plain draw `<id>-rustic`
 * (scripts/scenery_kit/tier_d_osm.py): the Gründerzeit base, a ground floor
 * of banded rustication under a cornice, and pediments over the first-floor
 * windows (the piano nobile). Central European only: the climates of
 * Prague, Vienna and Hamburg. A building picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit models with a `-rustic` sibling. */
export const RUSTIC_BASES: ReadonlySet<string> = new Set(['d-osm-residential-medium-mansard', 'd-osm-residential-medium-gable']);

/** The climates whose towns build it. */
export const RUSTIC_CLIMATES: ReadonlySet<string> = new Set(['continental', 'oceanic']);

/** The share of those still plain that take it. */
export const RUSTIC_SHARE = 0.5;

/** The model a building of `id` draws with in place of `assetId`. */
export const rusticId = (assetId: string, id: number): string =>
  RUSTIC_BASES.has(assetId) && (hashBuildingId(id ^ 0x3a9f6e15) % 1000) / 1000 < RUSTIC_SHARE ? `${assetId}-rustic` : assetId;
