/**
 * `outbuildings` (docs/graphics-roadmap.md) — counted as the game draws
 * Boston from its landscape bundle, one footprint in thirteen was under
 * 40 m² (garages, sheds, kiosks, most only tagged `yes`), and a small one
 * among the homes took the small home squeezed to half its width, a doll's
 * house by the river. The kit's garage and shed (scripts/scenery_kit/
 * tier_d_osm.py) are those lots' own buildings. Pure.
 */
import { hashBuildingId } from './buildingPalette';

/** The garage and the shed. */
export const OUTBUILDING_IDS = ['d-osm-outbuilding-garage', 'd-osm-outbuilding-shed'] as const;
/** Their authored heights, metres, to scale them from their own. */
export const OUTBUILDING_H: Readonly<Record<(typeof OUTBUILDING_IDS)[number], number>> = {
  'd-osm-outbuilding-garage': 2.72,
  'd-osm-outbuilding-shed': 2.8,
};
/** A home's footprint smaller than this (m²) is an outbuilding. */
export const OUTBUILDING_MAX_M2 = 36;
/** A footprint tagged a garage or a shed is one up to this (m²). */
export const TAGGED_OUTBUILDING_MAX_M2 = 60;
/** The tags that name one. */
const OUTBUILDING_TAGS: ReadonlySet<string> = new Set(['garage', 'garages', 'shed', 'carport', 'hut', 'allotment_house']);
/** The tags the board shed stands for: a shed, a hut, an allotment's garden house (Laube). */
const SHED_TAGS: ReadonlySet<string> = new Set(['shed', 'hut', 'allotment_house']);
/** The kit profiles an untagged small footprint takes an outbuilding for. */
const HOME_PROFILES: ReadonlySet<string> = new Set(['residential', 'house']);

/**
 * The outbuilding a footprint of `areaM2` draws, or null. A garage for a
 * garage's tag, a shed for a shed's, a hut's or a garden house's; untagged, by the id.
 */
export const outbuildingFor = (areaM2: number, tagKind: string | undefined, profile: string, id: number): (typeof OUTBUILDING_IDS)[number] | null => {
  const tagged = tagKind !== undefined && OUTBUILDING_TAGS.has(tagKind);
  if (tagged ? areaM2 >= TAGGED_OUTBUILDING_MAX_M2 : areaM2 >= OUTBUILDING_MAX_M2 || !HOME_PROFILES.has(profile)) return null;
  if (tagKind === 'garage' || tagKind === 'garages' || tagKind === 'carport') return OUTBUILDING_IDS[0];
  if (tagKind !== undefined && SHED_TAGS.has(tagKind)) return OUTBUILDING_IDS[1];
  return OUTBUILDING_IDS[hashBuildingId(id ^ 0x4e2a17b9) & 1]!;
};
