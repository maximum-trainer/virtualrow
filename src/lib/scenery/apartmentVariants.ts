/**
 * `apartment-variants` (docs/graphics-roadmap.md) — the post-war apartment
 * blocks had one model a size: on Boston's course the large slab alone was
 * one building in twenty (87 of 1,780), the two-storey walk-up one in thirty.
 * Now a quarter each of the large slabs wear ribbon windows over a glazed
 * ground floor, or balconies stacked in five bays; a quarter each of the
 * walk-ups a low pitched roof, or an open access deck along the front
 * (scripts/scenery_kit/tier_d_osm.py). Every copy of a repeated block picks
 * by its own id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** Each apartment block and its variants, a quarter each. */
export const APARTMENT_VARIANTS: Readonly<Record<string, readonly [string, string]>> = {
  'd-osm-apartments-large': ['d-osm-apartments-large-ribbons', 'd-osm-apartments-large-balconies'],
  'd-osm-apartments-small': ['d-osm-apartments-small-gable', 'd-osm-apartments-small-deck'],
};

/** The model a building of `id` draws with in place of `assetId`. */
export const apartmentVariantId = (assetId: string, id: number): string => {
  const variants = APARTMENT_VARIANTS[assetId];
  if (!variants) return assetId;
  const q = hashBuildingId(id ^ 0x58e1c3a9) & 3;
  return q < 2 ? variants[q]! : assetId;
};
