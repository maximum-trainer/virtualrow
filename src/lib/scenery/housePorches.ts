/**
 * `house-porches` (docs/graphics-roadmap.md) — the small single home is the
 * commonest building on suburban courses (Boston 61), and every one of a
 * roof form had the same bare front: a door between two windows. A share now
 * draw `<id>-porch` (scripts/scenery_kit/tier_d_osm.py): a gabled entrance
 * portico on two posts over a deck and a step, its pediment to the street.
 * The rows of those homes (`-x2`, `-x3-d2-hip`, …) take one before each
 * front door. A building, or a row, picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit models with a `-porch` sibling: the small homes in gable, hip, gambrel and steep. */
export const HOUSE_PORCH_BASES: ReadonlySet<string> = new Set(
  ['d-osm-residential-small', 'd-osm-house-small'].flatMap((home) => ['', '-hip', '-gambrel', '-steep'].map((form) => `${home}${form}`)),
);

/** The rows of those homes, in the same roof forms (`osmTerraces.ts`, `regional-roofs`). */
const PORCH_ROW = /^d-osm-(residential|house)-small-x[123](-d2)?(-(hip|steep|gambrel))?$/;

/** Whether `assetId` has a `-porch` sibling. */
export const hasPorchVariant = (assetId: string): boolean => HOUSE_PORCH_BASES.has(assetId) || (PORCH_ROW.test(assetId) && assetId !== 'd-osm-residential-small-x1' && assetId !== 'd-osm-house-small-x1');

/** The share of those that take it. */
export const HOUSE_PORCH_SHARE = 0.4;

/**
 * `regional-architecture` — the share in Europe (oceanic, continental, boreal,
 * Mediterranean): the gabled portico is a North American and Australian
 * front; a European home mostly opens on a plain door or a hood.
 */
export const HOUSE_PORCH_SHARE_EUROPE = 0.15;

/** The model a building of `id` draws with in place of `assetId`, `share` of them porched. */
export const housePorchId = (assetId: string, id: number, share: number = HOUSE_PORCH_SHARE): string =>
  hasPorchVariant(assetId) && (hashBuildingId(id ^ 0x5f1c8a63) % 1000) / 1000 < share ? `${assetId}-porch` : assetId;
