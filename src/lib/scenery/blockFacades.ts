/**
 * `block-facades` (docs/graphics-roadmap.md) — the flat seven-storey block
 * and its variants (setbacks, gardens, shops, balconies, ribbons, oriels)
 * were a fifth of Boston's buildings, and its commonest models. Before any
 * of those, a share of the plain flat blocks take one of three more fronts
 * (scripts/scenery_kit/tier_d_osm.py): pilasters under a heavy cornice,
 * loggias, or a ground-floor arcade. A building picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit block the fronts apply to: the flat one. */
export const BLOCK_FACADE_BASE = 'd-osm-residential-large';
/** The three fronts. */
export const BLOCK_FACADES = ['pilasters', 'loggias', 'arcade'] as const;
/** The share of the flat blocks that take one (a third of it each). */
export const BLOCK_FACADE_SHARE = 0.24;

/** The model a building of `id` draws in place of `assetId`. */
export const blockFacadeId = (assetId: string, id: number): string => {
  if (assetId !== BLOCK_FACADE_BASE) return assetId;
  const u = (hashBuildingId(id ^ 0x47b1e2d3) % 1000) / 1000;
  return u < BLOCK_FACADE_SHARE ? `${assetId}-${BLOCK_FACADES[Math.floor((u / BLOCK_FACADE_SHARE) * BLOCK_FACADES.length)]!}` : assetId;
};
