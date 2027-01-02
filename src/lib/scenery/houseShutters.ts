/**
 * `house-shutters` (docs/graphics-roadmap.md) — the small homes still plain
 * after `house-porches` had a bare front; a New England or French cottage
 * hangs a pair of shutters beside each window. A share of those draw
 * `<id>-shutters` (scripts/scenery_kit/tier_d_osm.py): two boards beside
 * each front window, in the door's paint. (The facade shader knows only a
 * window's own pane, not the wall beside it, so this is geometry.) A
 * building picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';
import { HOUSE_PORCH_BASES } from './housePorches';

/**
 * `regional-architecture` — the low hips (`d-osm-{house,residential}-small-low`)
 * have one too: the Mediterranean home's board shutters under its coppi.
 * Only with the flag (`houseShutterId`'s `lowHips`).
 */
export const LOW_SHUTTER_BASES: ReadonlySet<string> = new Set(['d-osm-house-small-low', 'd-osm-residential-small-low']);

/** The kit models with a `-shutters` sibling: the porch's single homes, and the low hips. */
export const HOUSE_SHUTTER_BASES: ReadonlySet<string> = new Set([...HOUSE_PORCH_BASES, ...LOW_SHUTTER_BASES]);

/** The share of those still plain that take it (after the porches' 0.4: about a quarter of all). */
export const HOUSE_SHUTTER_SHARE = 0.45;

/**
 * `regional-architecture` — the share round the Mediterranean (the Po plain
 * included): Rome's, Turin's and Barcelona's homes mostly hang persiane.
 */
export const HOUSE_SHUTTER_SHARE_MEDITERRANEAN = 0.6;

/**
 * The New England home's rows (`osmTerraces.ts`) in its four roof forms:
 * Boston's commonest models once the single homes varied (2026-12-28). The
 * terrace set serves `<row>-shutters`, boards beside each front window of
 * the front row.
 */
const SHUTTER_ROW = /^d-osm-residential-small-x[123](-d2)?(-(hip|steep|gambrel))?$/;

/** Whether `assetId` has a `-shutters` sibling it may draw (the low hips' only with `lowHips`). */
export const hasShutterVariant = (assetId: string, lowHips = false): boolean =>
  (HOUSE_SHUTTER_BASES.has(assetId) && (lowHips || !LOW_SHUTTER_BASES.has(assetId))) ||
  (SHUTTER_ROW.test(assetId) && assetId !== 'd-osm-residential-small-x1');

/**
 * The model a building of `id` draws with in place of `assetId`, `share` of
 * them shuttered; `lowHips` (`regional-architecture`) lets the low hips take theirs.
 */
export const houseShutterId = (assetId: string, id: number, share: number = HOUSE_SHUTTER_SHARE, lowHips = false): string =>
  hasShutterVariant(assetId, lowHips) && (hashBuildingId(id ^ 0x1f7a3c95) % 1000) / 1000 < share ? `${assetId}-shutters` : assetId;
