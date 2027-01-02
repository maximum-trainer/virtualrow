/**
 * `narrow-fronts` (docs/graphics-roadmap.md) — a town plot of six or seven
 * metres took the 14 m three-storey block squeezed to its width: over the
 * Stonehaven and Clyde courses every such block near the water stood at
 * 0.46 of its width against its height, its 0.9 m windows drawn as slots.
 * The kit's narrow town house (7 m by 10 m, three storeys, its gable or its
 * eaves to the street) is that plot's own building. A footprint takes it
 * where it fits clearly better than the block, its front where the block's
 * was: turned, it showed a party wall with one row of windows to the water.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit building a narrow plot may take the town house for. */
export const NARROW_BASE = 'd-osm-residential-medium';
/** The town house: gable to the street, or eaves. */
export const NARROW_IDS = ['d-osm-residential-narrow', 'd-osm-residential-narrow-eaves'] as const;
/** How much better (in log-stretch of the worse axis) the town house must fit. */
export const NARROW_MARGIN = 0.2;

const misfit = (s: number): number => Math.abs(Math.log(s));

/**
 * The town house a footprint takes, or null to keep the block. `block` is
 * the block's worse-axis misfit as it would stand; `along`/`across` the
 * town house's stretches (footprint over model, against height).
 */
export const narrowFrontFor = (block: number, along: number, across: number, id: number): string | null =>
  Math.max(misfit(along), misfit(across)) < block - NARROW_MARGIN ? NARROW_IDS[hashBuildingId(id ^ 0x6b43a9b5) & 1]! : null;
