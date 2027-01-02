/**
 * `stepped-gables` (docs/graphics-roadmap.md) — the narrow town house with
 * its gable to the street stood under a plain triangle, where Hamburg,
 * Lübeck, Amsterdam or Gdańsk raise the gable wall in steps past the roof.
 * In northern and central Europe (the caller gates the climate) a share of
 * them now draw `d-osm-residential-narrow-stepped`
 * (scripts/scenery_kit/tier_d_osm.py), each step under a light coping, so a
 * row reads as a sawtooth skyline from the water. A building picks by its id
 * hash. The three-storey gabled block steps its two end gables the same way
 * (`d-osm-residential-medium-gable-stepped`), a smaller share. Pure.
 */
import type { TreeClimate } from './treeClimate';
import { hashBuildingId } from './buildingPalette';

/** The gable-fronted town house that may take the stepped gable. */
export const STEPPED_BASE = 'd-osm-residential-narrow';
/** Its stepped sibling. */
export const STEPPED_ID = 'd-osm-residential-narrow-stepped';
/** The share of them that take it. */
export const STEPPED_SHARE = 0.4;
/** The three-storey gabled block, whose end gables may step too. */
export const STEPPED_BLOCK_BASE = 'd-osm-residential-medium-gable';
/** Its stepped sibling. */
export const STEPPED_BLOCK_ID = 'd-osm-residential-medium-gable-stepped';
/** The share of the blocks that take it (before their other variants). */
export const STEPPED_BLOCK_SHARE = 0.08;
/** Where stepped gables are built. */
export const STEPPED_CLIMATES: ReadonlySet<TreeClimate> = new Set<TreeClimate>(['oceanic', 'continental', 'boreal']);

/** `regional-architecture` — Scandinavia steps its gables half as often as the Hanseatic plain. */
export const STEPPED_BOREAL_SCALE = 0.5;

/** The model a building of `id` draws with in place of `assetId`; `scale` multiplies both shares. */
export const steppedGableId = (assetId: string, id: number, scale = 1): string => {
  const u = (hashBuildingId(id ^ 0x2c5e8f71) % 1000) / 1000;
  if (assetId === STEPPED_BASE) return u < STEPPED_SHARE * scale ? STEPPED_ID : assetId;
  if (assetId === STEPPED_BLOCK_BASE) return u < STEPPED_BLOCK_SHARE * scale ? STEPPED_BLOCK_ID : assetId;
  return assetId;
};
