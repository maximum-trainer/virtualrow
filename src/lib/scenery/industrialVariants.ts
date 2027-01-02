/**
 * `industrial-variants` (docs/graphics-roadmap.md) — every works was the same
 * steel-clad shed in three sizes, the small one a dozen times on a route.
 * Half of the small sheds now draw `-sawtooth` (a workshop under a
 * north-light sawtooth roof, the glazed faces to the front) and half of the
 * medium halls `-warehouse` (a brick riverside warehouse: stacked loading
 * doors under a hoist beam in the gable, punched windows in rows), from
 * scripts/scenery_kit/tier_d_osm.py. A building picks by its id hash. Pure.
 */
import { hashBuildingId } from './buildingPalette';
import { packKitMaterial } from './buildingMaterials';

/** The kit models with a variant, and its suffix. */
export const INDUSTRIAL_VARIANTS: Readonly<Record<string, string>> = {
  'd-osm-industrial-small': 'sawtooth',
  'd-osm-industrial-medium': 'warehouse',
};

/** The share of those that take it. */
export const INDUSTRIAL_VARIANT_SHARE = 0.5;

/** The model a building of `id` draws with in place of `assetId`. */
export const industrialVariantId = (assetId: string, id: number): string => {
  const suffix = Object.hasOwn(INDUSTRIAL_VARIANTS, assetId) ? INDUSTRIAL_VARIANTS[assetId] : undefined;
  return suffix !== undefined && (hashBuildingId(id ^ 0x5c4e2a17) % 1000) / 1000 < INDUSTRIAL_VARIANT_SHARE ? `${assetId}-${suffix}` : assetId;
};

/**
 * The warehouse's material code: brick under slate, without the works bit,
 * so the facade shader does not dress its brick in ribbed cladding (it
 * read as a clad store with punched windows). `null` for any other model.
 */
export const industrialMaterialCode = (variantId: string): number | null =>
  variantId.endsWith('-warehouse') ? packKitMaterial({ facade: 'brick', roof: 'slate' }) : null;
