/**
 * `block-setbacks` (docs/graphics-roadmap.md) — the flat seven-storey block
 * stood to one roofline everywhere it is flat (all of North America's, the
 * south's and Asia's, and Europe's slabs), so a skyline of them read as one
 * box repeated. A share of them now draw `<id>-setback`
 * (scripts/scenery_kit/tier_d_osm.py): six storeys, then a top storey
 * stepped back 2 m behind a terrace rail. A building picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit models with a `-setback` sibling: only the flat base of each. */
export const SETBACK_BASES: ReadonlySet<string> = new Set(['d-osm-residential-large']);

/** The share of those that take it. */
export const SETBACK_SHARE = 0.35;

/** The model a building of `id` draws with in place of `assetId`. */
export const setbackId = (assetId: string, id: number): string =>
  SETBACK_BASES.has(assetId) && (hashBuildingId(id ^ 0x3fa94c27) % 1000) / 1000 < SETBACK_SHARE ? `${assetId}-setback` : assetId;
