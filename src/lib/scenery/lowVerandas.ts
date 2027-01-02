/**
 * `low-verandas` (docs/graphics-roadmap.md) — the two-storey house
 * (`storey-fit`) was among Boston's commonest buildings in each of its few
 * variants. In North America and Australia a share now draw `<id>-veranda`
 * first (scripts/scenery_kit/tier_d_osm.py): a veranda across the whole
 * front, deck, posts, railing, steps and roof. A building picks by its id
 * hash; the caller gates the climate. Pure.
 */
import { hashBuildingId } from './buildingPalette';
import type { TreeClimate } from './treeClimate';

/** The climates whose houses wear verandas. */
export const VERANDA_CLIMATES: ReadonlySet<TreeClimate> = new Set<TreeClimate>(['na-east', 'na-south', 'na-west', 'na-pacific', 'australia']);

/**
 * `regional-architecture` — and the tropics' and southern Africa's: the
 * Queenslander's and the Cape stoep's veranda (New Zealand reads Australia's).
 */
export const VERANDA_CLIMATES_REGIONAL: ReadonlySet<TreeClimate> = new Set<TreeClimate>([...VERANDA_CLIMATES, 'tropical', 'southern-africa']);

/** The two-storey houses with a `-veranda` sibling. */
export const VERANDA_BASES: ReadonlySet<string> = new Set([
  'd-osm-residential-medium-low',
  'd-osm-residential-medium-gable-low',
  'd-osm-residential-medium-mansard-low',
]);

/** The share of those that take it. */
export const VERANDA_SHARE = 0.25;

/** The model a building of `id` draws with in place of `assetId`. */
export const verandaId = (assetId: string, id: number): string =>
  VERANDA_BASES.has(assetId) && (hashBuildingId(id ^ 0x6d29c4a1) % 1000) / 1000 < VERANDA_SHARE ? `${assetId}-veranda` : assetId;
