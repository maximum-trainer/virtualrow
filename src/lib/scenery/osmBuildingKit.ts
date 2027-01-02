/**
 * #890 FR3 — the generic OSM-building kit catalogue (D3b: 6 profiles × 3
 * size bands = 18 GLBs).
 *
 * This module is the data-model scaffold for the renderer swap. It names the
 * 18 kit ids a follow-up PR will author (via `scripts/build_scenery.py`), and
 * it maps an OSM `building=*` tag plus a height in metres to `(profile,
 * sizeBand, assetId)`. The existing extrusion path in
 * `src/lib/renderer/passes/buildings.ts` still owns the draw call; this
 * module changes no pixels on its own. Once the 18 GLBs land, the OSM
 * building spec builder swaps to look up `osmBuildingKitKey` and drive
 * `sceneryMeshPass` instead of the `buildings.wgsl` extruder.
 *
 * Not to be confused with `buildingPalette.ts` — that is the extrusion
 * palette (`residential | commercial | industrial | fallback`). The kit
 * profile set is wider (adds `house`, `apartments`, `church`) because kit
 * geometry can carry the silhouette the palette flattens.
 */

export const OSM_BUILDING_PROFILES = [
  'residential',
  'commercial',
  'industrial',
  'house',
  'apartments',
  'church',
] as const;

export type OsmBuildingProfile = (typeof OSM_BUILDING_PROFILES)[number];

export const BUILDING_SIZE_BANDS = ['small', 'medium', 'large'] as const;

export type BuildingSizeBand = (typeof BUILDING_SIZE_BANDS)[number];

/** Resolved kit entry: the asset id the scenery mesh pass will instance. */
export interface OsmBuildingKitKey {
  profile: OsmBuildingProfile;
  sizeBand: BuildingSizeBand;
  assetId: string;
}

/** Height (metres) below which a building is `small`. */
export const SIZE_BAND_SMALL_MAX_M = 7;
/** Height (metres) below which a building is `medium`; at or above, `large`. */
export const SIZE_BAND_MEDIUM_MAX_M = 18;

/**
 * Map an OSM `building=*` tag value onto one of the six kit profiles.
 * Unknown / generic values fall back to `residential` (which is also
 * OSM's `building=yes` default read).
 *
 * The folds keep the kit cardinality at 6 while covering the OSM mix the
 * Overpass extractor sees in the fixture routes:
 * - `retail | office` → `commercial`
 * - `warehouse` → `industrial`
 * - `detached | terrace | semidetached_house | bungalow` → `house`
 * - `chapel | cathedral | mosque | temple | synagogue` → `church`
 */
export const osmBuildingProfileFor = (tags: {
  building?: string;
}): OsmBuildingProfile => {
  const raw = tags.building?.toLowerCase().trim();
  if (!raw) return 'residential';
  switch (raw) {
    case 'residential':
    case 'commercial':
    case 'industrial':
    case 'house':
    case 'apartments':
    case 'church':
      return raw;
    case 'retail':
    case 'office':
      return 'commercial';
    case 'warehouse':
      return 'industrial';
    case 'detached':
    case 'terrace':
    case 'semidetached_house':
    case 'bungalow':
      return 'house';
    case 'chapel':
    case 'cathedral':
    case 'mosque':
    case 'temple':
    case 'synagogue':
      return 'church';
    default:
      return 'residential';
  }
};

/**
 * Pick a size band from a building height. Non-finite or non-positive
 * heights are treated as `small` (a tagless OSM footprint with no height
 * ends up on the smallest kit entry rather than crashing the lookup).
 */
export const buildingSizeBandFor = (heightM: number): BuildingSizeBand => {
  if (Number.isNaN(heightM) || heightM <= 0) return 'small';
  if (heightM < SIZE_BAND_SMALL_MAX_M) return 'small';
  if (heightM < SIZE_BAND_MEDIUM_MAX_M) return 'medium';
  return 'large';
};

const assetIdFor = (profile: OsmBuildingProfile, sizeBand: BuildingSizeBand): string =>
  `d-osm-${profile}-${sizeBand}`;

/** Resolve an OSM tagset + height into the kit entry it should draw from. */
export const osmBuildingKitKey = (
  tags: { building?: string },
  heightM: number,
): OsmBuildingKitKey => {
  const profile = osmBuildingProfileFor(tags);
  const sizeBand = buildingSizeBandFor(heightM);
  return { profile, sizeBand, assetId: assetIdFor(profile, sizeBand) };
};

/**
 * `regional-architecture` — the campus, civic and public buildings the
 * residential fold (`osmBuildingProfileFor`) took for homes: on Boston's
 * Charles one footprint in eleven is a university, dormitory or school, and
 * under 18 m each drew a pastel clapboard home with a porch or a two-decker's
 * stacked porches. A boathouse went the same way. Read from OSM
 * `building=*` (the only tag a footprint carries).
 */
export const INSTITUTION_TAGS: ReadonlySet<string> = new Set([
  'university', 'college', 'dormitory', 'school', 'kindergarten', 'hospital',
  'civic', 'public', 'government', 'townhall', 'library', 'museum', 'boathouse',
]);

/** What an institution tag draws: a boathouse, another institution, or null for every other tag. */
export const institutionKind = (tag: string | undefined): 'institution' | 'boathouse' | null => {
  const raw = tag?.toLowerCase().trim() ?? '';
  if (!INSTITUTION_TAGS.has(raw)) return null;
  return raw === 'boathouse' ? 'boathouse' : 'institution';
};

/**
 * `regional-architecture` — an institution's kit entry: the commercial block
 * of its band (the four-storey one below 18 m, the eight-storey one above),
 * whose masonry siblings stand for a college range, a school or a hospital.
 */
export const institutionKitKey = (heightM: number): OsmBuildingKitKey => {
  const sizeBand: BuildingSizeBand = buildingSizeBandFor(heightM) === 'large' ? 'large' : 'medium';
  return { profile: 'commercial', sizeBand, assetId: assetIdFor('commercial', sizeBand) };
};

/**
 * Every kit id the follow-up GLB-authoring PR will create. Enumerated here
 * (rather than computed at use-time) so a missing entry is a build-time
 * failure the kit-catalogue test can read.
 */
export const OSM_BUILDING_KIT_IDS: readonly string[] = OSM_BUILDING_PROFILES.flatMap((profile) =>
  BUILDING_SIZE_BANDS.map((band) => assetIdFor(profile, band)),
);
