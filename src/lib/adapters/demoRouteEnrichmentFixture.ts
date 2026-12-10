// #1203 — bundled OSM + elevation inputs for the Charles River demo route.
//
// The signed-out demo must not reach Overpass, OpenTopoData or Open-Meteo,
// but the engine renders it with the same enrichment pipeline it uses for
// any rownative route. So we bake the raw inputs once on a GitHub Actions
// runner (`.github/workflows/osm-fixtures.yml`), commit them under
// `public/assets/rownative/`, and read them back here at runtime via a
// same-origin fetch. If the fixtures are missing (early PR, local dev
// without the bake), the loader returns null and the service falls back to
// authored scenery overrides.

import { assetUrl } from '../utils/assetUrl';
import type { OverpassElement } from './routeEnrichmentService';

export interface DemoRouteEnrichmentInputs {
  readonly water: OverpassElement[];
  readonly scenery: OverpassElement[];
  readonly elevation: Array<number | null>;
  readonly bakedAt: string;
}

const WATER_URL = 'assets/rownative/charles-demo-osm-water.json';
const SCENERY_URL = 'assets/rownative/charles-demo-osm-scenery.json';
const ELEVATION_URL = 'assets/rownative/charles-demo-elevation.json';

/** Cache: the fetch only runs once per page load, success or 404. */
let inflight: Promise<DemoRouteEnrichmentInputs | null> | null = null;

const fetchJson = async <T>(path: string): Promise<T | null> => {
  try {
    const response = await fetch(assetUrl(path));
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
};

/**
 * Load the bundled OSM + elevation inputs for the demo route. Returns null
 * when any of the three bundled JSONs is missing or malformed, so the
 * enrichment service can fall through to its authored-scenery path.
 */
export const loadDemoRouteEnrichmentInputs = async (): Promise<DemoRouteEnrichmentInputs | null> => {
  if (typeof fetch !== 'function') return null;
  inflight ??= (async () => {
    const [water, scenery, elevation] = await Promise.all([
      fetchJson<{ elements?: OverpassElement[]; bakedAt?: string }>(WATER_URL),
      fetchJson<{ elements?: OverpassElement[] }>(SCENERY_URL),
      fetchJson<{ elevation?: Array<number | null> }>(ELEVATION_URL),
    ]);
    if (!water?.elements || !scenery?.elements || !elevation?.elevation) return null;
    return {
      water: water.elements,
      scenery: scenery.elements,
      elevation: elevation.elevation,
      bakedAt: water.bakedAt ?? 'unknown',
    };
  })();
  return inflight;
};

/** Reset the cache. Exposed for tests. */
export const resetDemoRouteEnrichmentInputsCache = (): void => {
  inflight = null;
};
