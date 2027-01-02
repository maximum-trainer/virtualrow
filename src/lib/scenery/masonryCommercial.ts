/**
 * `masonry-commercial` (docs/graphics-roadmap.md) — the four-storey
 * commercial block was one glass-banded box with steel mullions everywhere,
 * though an old city's commercial streets are mostly masonry with punched
 * windows. A share of them now draw `<id>-masonry`
 * (scripts/scenery_kit/tier_d_osm.py): punched windows front and back, a
 * glazed ground floor, a cornice and parapet, walls in the region's brick or
 * render. The eight-storey block has its own, with a tall shop floor
 * under a string course and its plant on the roof. A building picks by
 * its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit models with a `-masonry` sibling. */
export const MASONRY_COMMERCIAL_BASES: ReadonlySet<string> = new Set(['d-osm-commercial-medium', 'd-osm-commercial-large']);

/** The share of those that take it. */
export const MASONRY_COMMERCIAL_SHARE = 0.5;

/**
 * The four-storey block's own share: `commercial-lofts` takes half of
 * what it leaves, so a third here splits it evenly over masonry, lofts and
 * plain (it was the commonest model on Boston at a half).
 */
export const MASONRY_MEDIUM_SHARE = 1 / 3;

const shareOf = (assetId: string): number => (assetId === 'd-osm-commercial-medium' ? MASONRY_MEDIUM_SHARE : MASONRY_COMMERCIAL_SHARE);

/** The model a building of `id` draws with in place of `assetId`. */
export const masonryCommercialId = (assetId: string, id: number): string =>
  MASONRY_COMMERCIAL_BASES.has(assetId) && (hashBuildingId(id ^ 0x71d3c2e9) % 1000) / 1000 < shareOf(assetId) ? `${assetId}-masonry` : assetId;

/**
 * `masonry-fronts` — the masonry commercial block became Boston's commonest
 * model once big footprints stood as rows of it (`small-perimeter`). A third
 * each now take brick piers through the upper floors (`-piers`) or a corbelled
 * frieze under a heavy cornice (`-arched`).
 */
export const MASONRY_FRONTS = ['d-osm-commercial-medium-masonry-piers', 'd-osm-commercial-medium-masonry-arched'] as const;

/** The model a building of `id` draws in place of `assetId`. */
export const masonryFrontId = (assetId: string, id: number): string =>
  assetId === 'd-osm-commercial-medium-masonry' ? ([assetId, ...MASONRY_FRONTS][hashBuildingId(id ^ 0x3c81f6b5) % 3] ?? assetId) : assetId;
