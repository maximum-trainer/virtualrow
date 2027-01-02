/**
 * `shop-variants` (docs/graphics-roadmap.md) — the small shop is the
 * commonest building on Boston 61 (some 70 in one view) and had one look.
 * A third draw `<id>-cornice`, a main-street front with a heavy cornice on
 * corbels, corner pilasters and window hoods; a third `<id>-awning`, a
 * canvas awning over the shopfront and a blade sign
 * (scripts/scenery_kit/tier_d_osm.py). A building, or a row's copy, picks by
 * its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The kit models with shop variants. */
export const SHOP_VARIANT_BASES: ReadonlySet<string> = new Set(['d-osm-commercial-small']);

/** The variants, each taking an equal share beside the base. */
export const SHOP_VARIANTS = ['cornice', 'awning'] as const;

/** The model a building of `id` draws with in place of `assetId`. */
export const shopVariantId = (assetId: string, id: number): string => {
  if (!SHOP_VARIANT_BASES.has(assetId)) return assetId;
  const pick = hashBuildingId(id ^ 0x4e6b2d19) % (SHOP_VARIANTS.length + 1);
  return pick === 0 ? assetId : `${assetId}-${SHOP_VARIANTS[pick - 1]!}`;
};
