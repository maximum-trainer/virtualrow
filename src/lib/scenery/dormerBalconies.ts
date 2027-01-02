/**
 * `dormer-balconies` (docs/graphics-roadmap.md) — the three-storey block with
 * dormers (`house-dormers`) had become Prague's commonest model, a bare front
 * under its two dormers. Town houses as often carry both. A share of the
 * dormered ones now draw `<base>-dormers-balconies`
 * (scripts/scenery_kit/tier_d_osm.py): the dormers on the roof and the
 * balconies of `house-balconies` on the front below them. A building picks
 * by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The three-storey blocks whose `-dormers` model has a `-dormers-balconies` sibling. */
export const DORMER_BALCONY_BASES: ReadonlySet<string> = new Set(['d-osm-residential-medium', 'd-osm-residential-medium-gable']);

/** The share of the dormered ones that take it. */
export const DORMER_BALCONY_SHARE = 0.4;

/** The model a building of `id` draws with in place of `assetId`. */
export const dormerBalconyId = (assetId: string, id: number): string => {
  if (!assetId.endsWith('-dormers')) return assetId;
  const base = assetId.slice(0, -'-dormers'.length);
  return DORMER_BALCONY_BASES.has(base) && (hashBuildingId(id ^ 0x4b8d2f61) % 1000) / 1000 < DORMER_BALCONY_SHARE ? `${assetId}-balconies` : assetId;
};
