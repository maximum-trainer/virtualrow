/**
 * #1327 FR4 — the Overpass servers every client asks, in turn.
 *
 * Dan (12-13): alternate overpass.kumi.systems and overpass-api.de, no third
 * server. The bake (`scripts/bake-landscape-bundles.ts`) and the in-browser
 * fallbacks (`RouteEnrichmentService`, `LandscapeService`) share this list,
 * and each takes its endpoints from a rotation: request N starts on
 * endpoint N mod k and fails over through the rest, so neither server takes
 * every first try.
 */
export const OVERPASS_API_URL = 'https://overpass-api.de/api/interpreter';
/**
 * #741 FR4 — the public mirror. Since #1327 it shares the first try with the
 * main instance rather than only catching its failures.
 */
export const OVERPASS_MIRROR_URL = 'https://overpass.kumi.systems/api/interpreter';

/** Kumi first, then the main instance (#1327, Dan 12-13). */
export const OVERPASS_ENDPOINTS: readonly string[] = [OVERPASS_MIRROR_URL, OVERPASS_API_URL];

export interface OverpassRotation {
  /** The endpoints for the next request: a rotation of the list, its start one on from the last call's. */
  next(): readonly string[];
}

export const createOverpassRotation = (endpoints: readonly string[] = OVERPASS_ENDPOINTS): OverpassRotation => {
  let turn = 0;
  return {
    next: () => {
      if (endpoints.length === 0) return [];
      const start = turn % endpoints.length;
      turn += 1;
      return [...endpoints.slice(start), ...endpoints.slice(0, start)];
    },
  };
};
