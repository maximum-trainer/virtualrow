/**
 * `balcon-filant` (docs/graphics-roadmap.md) — the three-storey block with
 * balconies (`house-balconies`) had become Prague's commonest model, its
 * two pairs of balconies the same on every one. Paris's and Vienna's town
 * houses as often run one balcony across the whole front of the second
 * storey. A share of the balconied ones now draw `<base>-filant`
 * (scripts/scenery_kit/tier_d_osm.py): a narrow stone slab on brackets
 * under a wrought-iron railing from end to end, a door in every bay behind
 * it, and two short ones over the middle on the top floor. A building
 * picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The three-storey blocks whose `-balconies` model has a `-filant` sibling. */
export const FILANT_BASES: ReadonlySet<string> = new Set(['d-osm-residential-medium', 'd-osm-residential-medium-gable', 'd-osm-residential-medium-mansard']);

/** The share of the balconied ones that take it. */
export const FILANT_SHARE = 0.4;

/** The model a building of `id` draws with in place of `assetId`. */
export const filantId = (assetId: string, id: number): string => {
  if (!assetId.endsWith('-balconies')) return assetId;
  const base = assetId.slice(0, -'-balconies'.length);
  return FILANT_BASES.has(base) && (hashBuildingId(id ^ 0x71c3e5a9) % 1000) / 1000 < FILANT_SHARE ? `${base}-filant` : assetId;
};
