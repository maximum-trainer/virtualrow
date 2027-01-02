/**
 * `cornice-fronts` (docs/graphics-roadmap.md) — seen side-on from the boat on
 * Boston's course, a row of the three-storey mansard house stood as one
 * roofline: the same four lucarnes at the same height on every house of the
 * street, only the paint changing. The South End and Back Bay mix the mansard
 * with the Italianate front, and so do the classicist streets of Prague: some
 * plain and shop-fronted mansard houses still plain now draw `-cornice`, a
 * fourth, shorter storey under a flat roof behind a deep bracketed cornice, a
 * hood over every window (`_cornice_front` in scripts/scenery_kit/
 * tier_d_osm.py). Picked last, by the building's id. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The mansard houses that have a cornice-fronted model. */
export const CORNICE_BASES: ReadonlySet<string> = new Set(['d-osm-residential-medium-mansard', 'd-osm-residential-medium-mansard-shop']);
/** The share of those that take it. */
export const CORNICE_SHARE = 0.4;

/** The model a building of `id` draws with in place of `assetId`. */
export const corniceId = (assetId: string, id: number): string =>
  CORNICE_BASES.has(assetId) && (hashBuildingId(id ^ 0x5c3e8a17) % 1000) / 1000 < CORNICE_SHARE ? `${assetId}-cornice` : assetId;
