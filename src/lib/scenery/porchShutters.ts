/**
 * `porch-shutters` (docs/graphics-roadmap.md) — the small home with a porch
 * (`house-porches`) had become Boston's commonest model, its two front
 * windows bare beside the portico. New England's homes as often carry both.
 * A share of the single homes with a porch now draw `<base>-porch-shutters`
 * (scripts/scenery_kit/tier_d_osm.py): the portico and a pair of shutters
 * beside each front window. A building picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';
import { HOUSE_PORCH_BASES } from './housePorches';

/** The share of the single homes with a porch that take it. */
export const PORCH_SHUTTER_SHARE = 0.4;

/** The model a building of `id` draws with in place of `assetId`. */
export const porchShutterId = (assetId: string, id: number): string => {
  if (!assetId.endsWith('-porch')) return assetId;
  const base = assetId.slice(0, -'-porch'.length);
  return HOUSE_PORCH_BASES.has(base) && (hashBuildingId(id ^ 0x3c6e1b87) % 1000) / 1000 < PORCH_SHUTTER_SHARE ? `${assetId}-shutters` : assetId;
};
