// ============================================================================
// AUTHORED SCENERY TRACKS — a route's dressing written down as data.
//
// Enrichment reads real geography from Overpass and Open-Meteo, which is the
// right source for a real course. The bundled demo route does not enrich
// (guests never reach the network), so its scenery schedule is authored here
// and feeds the same selection matrix every enriched route uses (issue #232).
//
// The bundled route is rownative course 142 — Charles River, DeWolfe boathouse
// to Soldiers Field (4.7 km, urban river; #1203).
// ============================================================================

import type {
  SceneryProfile,
  WaterBodyType,
} from '../../lib/adapters/routeEnrichmentService';

export interface SceneryBand {
  /** Upper bound of the band as a fraction of route length; the last band ends at 1. */
  untilProgress: number;
  profile: SceneryProfile;
  water: WaterBodyType;
  /** Human label, matching sections of the real course. */
  label: string;
}

export interface SceneryTrack {
  bands: SceneryBand[];
}

/** The bundled demo route, seeded by routeService. Kept as id='1' so persisted guest sessions still resolve. */
export const DEMO_ROUTE_ID = '1';

/**
 * Charles River — DeWolfe boathouse to Soldiers Field (#1203).
 *
 * The course climbs upriver through central Cambridge/Allston. The engine
 * enforces per-band contrast (#725 FR2/FR5), so even on an urban river we
 * alternate profiles rather than letting one profile hold the whole 4.7 km.
 * The water stays `river` throughout, with `lake` at the Charles basin
 * mouth below Soldiers Field so the finish band earns a wider silhouette.
 */
export const DEMO_SCENERY_TRACK: SceneryTrack = {
  bands: [
    { untilProgress: 0.2, profile: 'forest', water: 'stream', label: 'DeWolfe boathouse reach' },
    { untilProgress: 0.4, profile: 'farmland', water: 'river', label: 'Harvard business school bank' },
    { untilProgress: 0.6, profile: 'forest', water: 'river', label: 'Weeks Bridge reach' },
    { untilProgress: 0.8, profile: 'residential', water: 'river', label: 'Western Ave sweep' },
    { untilProgress: 1, profile: 'wetland', water: 'lake', label: 'Soldiers Field finish' },
  ],
};

/** The authored track for a route, or null when its dressing comes from enrichment. */
export const getRouteSceneryTrack = (routeId?: string | null): SceneryTrack | null =>
  routeId === DEMO_ROUTE_ID ? DEMO_SCENERY_TRACK : null;

const bandAt = (track: SceneryTrack, progress: number): SceneryBand => {
  const safe = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
  return track.bands.find((band) => safe < band.untilProgress) ?? track.bands[track.bands.length - 1];
};

/** The authored scenery profile at a point along the route. */
export const trackProfileAt = (track: SceneryTrack, progress: number): SceneryProfile =>
  bandAt(track, progress).profile;

/** The authored water body at a point along the route — Charles is a river throughout. */
export const trackWaterAt = (track: SceneryTrack, progress: number): WaterBodyType =>
  bandAt(track, progress).water;

/** Each profile the track uses, once, for resolving one model set per profile. */
export const trackProfiles = (track: SceneryTrack): SceneryProfile[] => [
  ...new Set(track.bands.map((band) => band.profile)),
];

/**
 * The water a profile sits beside, so one route can resolve its delta against a
 * lake while the rest of it stays a river. Model sets are resolved once per
 * profile, so the first band wearing the profile decides.
 */
export const trackWaterForProfile = (
  track: SceneryTrack,
  profile: SceneryProfile,
): WaterBodyType => track.bands.find((band) => band.profile === profile)?.water ?? 'unknown';
