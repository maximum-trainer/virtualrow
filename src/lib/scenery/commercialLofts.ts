/**
 * `commercial-lofts` (docs/graphics-roadmap.md) — the four-storey commercial
 * block stood in a city as the glass-band office or, with
 * `masonry-commercial`, a punched-window masonry block; three side by side
 * read as one building printed thrice. Half of those still glass-band now
 * draw `<id>-loft` (scripts/scenery_kit/tier_d_osm.py): an old warehouse loft
 * with brick piers between five bays, a wide three-light window per bay, a
 * shopfront band and a stepped cornice. A building picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit models with a `-loft` sibling. */
export const COMMERCIAL_LOFT_BASES: ReadonlySet<string> = new Set(['d-osm-commercial-medium']);

/** The share of those that take it. */
export const COMMERCIAL_LOFT_SHARE = 0.5;

/** The model a building of `id` draws with in place of `assetId`. */
export const commercialLoftId = (assetId: string, id: number): string =>
  COMMERCIAL_LOFT_BASES.has(assetId) && (hashBuildingId(id ^ 0x2b8e61f3) % 1000) / 1000 < COMMERCIAL_LOFT_SHARE ? `${assetId}-loft` : assetId;

/**
 * `loft-fronts` — the brick loft became Boston's commonest model. A third
 * each now carry a timber water tank on a steel stand on the roof (`-tank`)
 * or a painted wall sign with a blade sign at the corner (`-sign`).
 */
export const LOFT_FRONTS = ['d-osm-commercial-medium-loft-tank', 'd-osm-commercial-medium-loft-sign'] as const;

/** The model a building of `id` draws in place of `assetId`. */
export const loftFrontId = (assetId: string, id: number): string =>
  assetId === 'd-osm-commercial-medium-loft' ? ([assetId, ...LOFT_FRONTS][hashBuildingId(id ^ 0x19c5a7e3) % 3] ?? assetId) : assetId;
