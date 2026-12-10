import { waterBodyFromName } from '../utils/waterBodyFromName';
import type { WaterRoute, Coordinate, RouteFormData } from '../types/index';
import { DEMO_ROUTE_ID } from '../../components/rower3d/sceneryTrack';
import {
  demoRouteCoordinates,
  DEMO_ROUTE_NAME,
  DEMO_ROUTE_RN_ID,
  DEMO_ROUTE_RN_DISTANCE_M,
} from '../../data/demoRouteCoordinates';
import {
  exceedsDropAllowance,
  parseKMLCoordinateList,
  type ParsedCoordinateList,
  polylineLengthMeters,
  resampleCoordinates,
} from '../utils/coordinateUtils';
import { parseGeoJsonTrack, parseGpxTrack } from '../utils/trackParsers';
import { routeTotalDistanceMeters } from '../utils/geoUtils';
import type { GeometrySource } from '../types/index';
import { difficultyFromDistanceKm } from '../domain/routeTimeEstimate';

/**
 * Maximum spacing between consecutive points on an imported route.
 *
 * Matches the bundled demo route (~50 m between points), which is the
 * density the 3D camera and progress tracking were tuned against.
 * rownative courses arrive as start/finish gate centroids — sometimes only two
 * points for a 5 km course — so they are densified to this before reaching the
 * engine. See issue #189.
 */
export const IMPORT_RESAMPLE_MAX_GAP_M = 50;

/**
 * Tag marking a route whose geometry is nothing but gate centroids.
 *
 * Kept as an alias for `geometrySource === 'gate-chain'` so anything filtering
 * on it before issue #194 still works. Point count no longer decides it: a
 * 35-gate course is still gates-only, and a 9-point attached track is not.
 */
export const OUTLINE_ONLY_TAG = 'outline-only';

/** Prefix of the tag that records where a route's geometry came from. */
export const GEOMETRY_SOURCE_TAG_PREFIX = 'geometry:';

/**
 * Show rownative's own distance alongside ours once the two differ by more
 * than this fraction. Their figure is a straight-line gate chain by
 * definition, so a meandering river routinely lands well outside it.
 *
 * R-11 proposes 15 %, but issue #194's own open question asks whether that is
 * too high — and it is: Castle to Crane, the case AC-10 names, is 12 % out
 * (21.95 km of river against a 19.6 km straight line) and would be hidden.
 * 10 % still leaves every gate-chain course quiet, where the two figures
 * agree to within a percent by construction.
 */
export const DISTANCE_DISCREPANCY_THRESHOLD = 0.10;

/** A parsed KML placemark with its coordinate sequence, ready to import as a route. */
export interface KMLImportCandidate {
  name: string;
  description: string;
  coordinates: Coordinate[];
  /**
   * Coordinates that were present in the file but unusable. Zero for a clean
   * import; a small number means the file had junk rows that were skipped. An
   * import where these exceed MAX_DROPPED_POINT_RATIO is refused outright, so
   * this never reports a majority of the track (#191, KV-2).
   */
  droppedPoints: number;
}

export interface RownativeRouteImportData {
  id: string;
  name: string;
  country: string;
  /** The resolved polyline. Its length is the route's distance. */
  coordinates: Coordinate[];
  /** Where `coordinates` came from. Drives the badge and the outline-only tag. */
  geometrySource: GeometrySource;
  /** rownative's own `distance_m`, kept for display only. */
  externalDistanceMeters?: number;
  status?: string;
  /** #747 FR3: why a better line was refused, shown on the route card. */
  geometryWarnings?: string[];
  /** #753 FR1: gate centres where the course turns back. */
  stakeTurns?: Coordinate[];
}

/**
 * Discriminated union returned by importRouteFromKML:
 * - success: exactly one route was found and created
 * - error: the file could not be parsed or contained no valid routes
 * - selectionRequired: multiple placemarks found; caller must let the user choose one
 *   via finalizeKMLImport()
 */
export type KMLImportResult =
  | { status: 'success'; route: WaterRoute }
  | { status: 'error'; error: string }
  | { status: 'selectionRequired'; candidates: KMLImportCandidate[] };


// Data service for water routes
/**
 * A rownative import's water tag, from its name (#413). Returned as a tag
 * string when the classifier finds one, else undefined so the `filter` drops
 * it — the tag list does not grow an entry for `unknown` (AC4.2).
 */
const waterTagOrUndefined = (name: string): string | undefined => {
  const type = waterBodyFromName(name);
  return type === 'unknown' ? undefined : type;
};

/**
 * The fields a rownative import derives from its line (#194 R-5, #413, #756):
 * shared by the import and by an in-place geometry swap (#750) so the two can
 * never disagree about a route's distance or tags.
 */
const rownativeGeometryFields = (
  data: Pick<RownativeRouteImportData, 'id' | 'name' | 'coordinates' | 'geometrySource' | 'status'>,
) => {
  // Distance is a property of the geometry, measured once, here (issue #194
  // R-5). rownative's distance_m is a straight-line gate chain by its own
  // schema, so it cannot describe a course that bends; it is display only.
  //
  // Kept to metre precision rather than R-5's two decimal places: AC-6 and
  // AC-7 require the stored distance to be within 1 m of both the polyline
  // and the engine's own total, and rounding to 10 m cannot do that. Cards
  // format it for display.
  const distanceKm = Math.round(polylineLengthMeters(data.coordinates)) / 1000;
  const difficulty: WaterRoute['difficulty'] = difficultyFromDistanceKm(distanceKm);
  const normalizedStatus = data.status?.trim().toLowerCase();
  const sourceTag = normalizedStatus ? `status:${normalizedStatus}` : undefined;
  const isGateChain = data.geometrySource === 'gate-chain';
  return {
    distanceKm,
    difficulty,
    estimatedTimeMin: Math.round((distanceKm / 3.5) * 60),
    coordinates: resampleCoordinates(data.coordinates, IMPORT_RESAMPLE_MAX_GAP_M),
    tags: [
      'rownative',
      'imported',
      sourceTag,
      `${GEOMETRY_SOURCE_TAG_PREFIX}${data.geometrySource}`,
      isGateChain ? OUTLINE_ONLY_TAG : undefined,
      // The name is the only water signal rownative gives us (#413).
      // Written here so the tag path in `inferRouteWaterBodyType` picks it
      // up as it does any curated tag. `unknown` earns no tag — the list
      // does not grow an entry for a guess (AC4.2).
      waterTagOrUndefined(data.name),
      // #756 FR4: sea courses are marked so the scene can draw one shore.
      waterBodyFromName(data.name) === 'open_water' ? 'coastal' : undefined,
    ].filter((tag): tag is string => Boolean(tag)),
  };
};

export class RouteService {
  private routes: WaterRoute[] = [];

  constructor() {
    this.initializeMockRoutes();
  }

  private initializeMockRoutes(): void {
    // Initialize with the single built-in demo route; additional rownative routes
    // are still added dynamically via importRouteFromRownative().
    // #1203 — demo route is rownative course 142 (Charles River, DeWolfe to
    // Soldiers Field Rev F). Coordinates are bundled so guests never reach the
    // network; the signed-in picker still imports the same course from the
    // rownative mirror on demand.
    const demoDistanceMeters = routeTotalDistanceMeters(demoRouteCoordinates);
    this.routes = [
      {
        // Shared with the authored scenery track, which keys off this id (#232).
        // Kept as '1' so persisted guest sessions still resolve.
        id: DEMO_ROUTE_ID,
        name: DEMO_ROUTE_NAME,
        description:
          "The 4.7 km Charles River course from the DeWolfe boathouse to the Soldiers Field metal posts. A classic Head of the Charles stretch: pull out of DeWolfe, climb past the Harvard business school bank, duck under Weeks Bridge, sweep through the Western Ave reach, and finish below Soldiers Field. Bundled with the app so it rows offline. (rownative course " +
          DEMO_ROUTE_RN_ID +
          ')',
        // Measured from the bundled coordinates; rownative's own distance
        // is kept separately as externalDistanceMeters for the badge.
        distance: Math.round(demoDistanceMeters) / 1000,
        difficulty: 'easy',
        location: 'Charles River, Boston, MA',
        coordinates: demoRouteCoordinates,
        elevationGain: 2, // tidal urban river, essentially flat
        estimatedTime: Math.round((demoDistanceMeters / 1000 / 3.5) * 60),
        tags: [
          'river',
          'scenic',
          'urban',
          'beginner-friendly',
          'charles-river',
          'head-of-the-charles',
          'rownative',
          `rownative-id:${DEMO_ROUTE_RN_ID}`,
        ],
        // #712 FR4 — authored biome schedule, since the demo route does not
        // enrich. Bands match DEMO_SCENERY_TRACK in sceneryTrack.ts (#1203).
        sceneryOverrides: [
          { fromMeters: 0, toMeters: 940, profile: 'forest-medium' },
          { fromMeters: 940, toMeters: 1880, profile: 'farmland' },
          { fromMeters: 1880, toMeters: 2820, profile: 'forest-medium' },
          { fromMeters: 2820, toMeters: 3760, profile: 'residential' },
          { fromMeters: 3760, toMeters: 100_000, profile: 'wetland' },
        ],
        source: 'rownative',
        externalId: DEMO_ROUTE_RN_ID,
        externalDistanceMeters: DEMO_ROUTE_RN_DISTANCE_M,
        geometrySource: 'gate-chain',
        createdAt: new Date('2026-12-10'),
      },
    ];
  }

  getAllRoutes(): WaterRoute[] {
    return [...this.routes];
  }

  getRouteById(id: string): WaterRoute | undefined {
    return this.routes.find((route) => route.id === id);
  }

  searchRoutes(query: string): WaterRoute[] {
    const lowerQuery = query.toLowerCase();
    return this.routes.filter(
      (route) =>
        route.name.toLowerCase().includes(lowerQuery) ||
        route.location.toLowerCase().includes(lowerQuery) ||
        route.tags.some((tag) => tag.toLowerCase().includes(lowerQuery))
    );
  }

  filterRoutesByDifficulty(difficulty: 'easy' | 'moderate' | 'hard'): WaterRoute[] {
    return this.routes.filter((route) => route.difficulty === difficulty);
  }

  filterRoutesByDistance(minKm: number, maxKm: number): WaterRoute[] {
    return this.routes.filter(
      (route) => route.distance >= minKm && route.distance <= maxKm
    );
  }

  createRoute(data: RouteFormData): WaterRoute {
    const distanceKm = data.distanceKm ?? this.calculateRouteDistance(data.coordinates);
    const newRoute: WaterRoute = {
      id: Date.now().toString(),
      name: data.name,
      description: data.description,
      distance: distanceKm,
      difficulty: data.difficulty,
      location: data.location,
      coordinates: data.coordinates,
      elevationGain: 0, // Would be calculated from elevation data
      estimatedTime: data.estimatedTimeMin ?? Math.round((distanceKm / 3.5) * 60), // Rough estimate
      imageUrl: data.imageUrl,
      tags: data.tags,
      createdAt: new Date(),
      source: data.source,
      externalId: data.externalId,
      geometrySource: data.geometrySource,
      externalDistanceMeters: data.externalDistanceMeters,
      ...(data.geometryWarnings?.length ? { geometryWarnings: data.geometryWarnings } : {}),
      ...(data.stakeTurns?.length ? { stakeTurns: data.stakeTurns } : {}),
    };

    this.routes.push(newRoute);
    return newRoute;
  }

  // Parse GPX XML into coordinates (trkpt or rtept)
  private parseGPX(gpxXml: string): Coordinate[] {
    try {
      return parseGpxTrack(gpxXml).coordinates;
    } catch {
      return [];
    }
  }

  // Parse GeoJSON string into coordinates (LineString / MultiLineString)
  private parseGeoJSON(geojsonStr: string): Coordinate[] {
    try {
      return parseGeoJsonTrack(geojsonStr).coordinates;
    } catch {
      return [];
    }
  }

  // Import route from a GPX string with metadata
  importRouteFromGPX(gpxXml: string, meta: { name: string; difficulty: 'easy' | 'moderate' | 'hard'; location?: string; tags?: string[]; imageUrl?: string }): WaterRoute | undefined {
    const coords = this.parseGPX(gpxXml);
    if (coords.length === 0) return undefined;
    
    const routeData: RouteFormData = {
      name: meta.name,
      description: meta.name,
      location: meta.location || 'Imported',
      difficulty: meta.difficulty,
      coordinates: coords,
      tags: meta.tags || [],
      imageUrl: meta.imageUrl,
    };
    return this.createRoute(routeData);
  }

  // Import route from a GeoJSON string
  importRouteFromGeoJSON(geojsonStr: string, meta: { name: string; difficulty: 'easy' | 'moderate' | 'hard'; location?: string; tags?: string[]; imageUrl?: string }): WaterRoute | undefined {
    const coords = this.parseGeoJSON(geojsonStr);
    if (coords.length < 2) return undefined;
    
    const routeData: RouteFormData = {
      name: meta.name,
      description: meta.name,
      location: meta.location || 'Imported',
      difficulty: meta.difficulty,
      coordinates: coords,
      tags: meta.tags || [],
      imageUrl: meta.imageUrl,
    };
    return this.createRoute(routeData);
  }

  private calculateRouteDistance(coordinates: Coordinate[]): number {
    // One geodesic for the whole app (issue #194 R-9) — see distanceBetweenMeters.
    return parseFloat((polylineLengthMeters(coordinates) / 1000).toFixed(1));
  }

  // ── KML import ──────────────────────────────────────────────────────────

  /**
   * Parse the text content of a KML <coordinates> element.
   *
   * Each tuple is "lng,lat[,alt]"; altitude is ignored. Tuples that are not
   * finite numbers or fall outside WGS-84 bounds are dropped and counted — the
   * caller refuses the import if too many of them are (#191, KV-2).
   */
  private parseKMLCoordinates(text: string): ParsedCoordinateList {
    return parseKMLCoordinateList(text);
  }

  /**
   * Parse a KML 2.2 file and return import candidates.
   * Each Placemark containing at least one LineString becomes one candidate.
   *
   * - Single candidate  → status 'success', route created immediately.
   * - Multiple candidates → status 'selectionRequired'; call finalizeKMLImport() after the
   *   user has chosen.
   * - Parse/validation failure → status 'error'.
   */
  importRouteFromKML(
    kmlString: string,
    meta: {
      name?: string;
      difficulty?: 'easy' | 'moderate' | 'hard';
      location?: string;
      tags?: string[];
    }
  ): KMLImportResult {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(kmlString, 'application/xml');

      // DOMParser returns a parseerror element instead of throwing
      if (doc.getElementsByTagName('parsererror').length > 0) {
        return { status: 'error', error: 'Invalid XML: the file could not be parsed.' };
      }

      const root = doc.documentElement;
      if (!root || root.localName.toLowerCase() !== 'kml') {
        return { status: 'error', error: 'Not a KML file: the root element must be <kml>.' };
      }

      // Document-level fallback name/description (used when Placemark has none)
      const docEl = doc.getElementsByTagNameNS('*', 'Document')[0];
      const docName = docEl?.getElementsByTagNameNS('*', 'name')[0]?.textContent?.trim() ?? '';
      const docDesc = docEl?.getElementsByTagNameNS('*', 'description')[0]?.textContent?.trim() ?? '';

      const placemarkEls = Array.from(doc.getElementsByTagNameNS('*', 'Placemark'));
      if (placemarkEls.length === 0) {
        return { status: 'error', error: 'No <Placemark> elements found in the KML file.' };
      }

      const candidates: KMLImportCandidate[] = [];

      for (const placemark of placemarkEls) {
        const lineStrings = Array.from(placemark.getElementsByTagNameNS('*', 'LineString'));
        if (lineStrings.length === 0) continue;

        const name =
          placemark.getElementsByTagNameNS('*', 'name')[0]?.textContent?.trim() ||
          docName ||
          meta.name ||
          'KML Route';
        const description =
          placemark.getElementsByTagNameNS('*', 'description')[0]?.textContent?.trim() ||
          docDesc ||
          '';

        // Merge coordinates from all LineStrings within this single Placemark
        const coords: Coordinate[] = [];
        let dropped = 0;
        let total = 0;
        for (const ls of lineStrings) {
          const coordsText =
            ls.getElementsByTagNameNS('*', 'coordinates')[0]?.textContent ?? '';
          const parsed = this.parseKMLCoordinates(coordsText);
          coords.push(...parsed.coordinates);
          dropped += parsed.dropped;
          total += parsed.total;
        }

        // A file this broken is not the file the user meant. Importing the
        // readable tenth of it as though it were the whole route is worse than
        // saying so.
        if (exceedsDropAllowance({ coordinates: coords, dropped, total })) {
          return {
            status: 'error',
            error:
              `Could not read ${dropped} of ${total} coordinates in "${name}". ` +
              'They are malformed or outside valid latitude/longitude range, ' +
              'which usually means the file is truncated or in a different ' +
              'coordinate system.',
          };
        }

        if (coords.length >= 2) {
          candidates.push({ name, description, coordinates: coords, droppedPoints: dropped });
        }
      }

      if (candidates.length === 0) {
        return {
          status: 'error',
          error:
            'No valid route found in the KML file. Each <LineString> must contain at least 2 coordinate points with valid lat/lng values.',
        };
      }

      if (candidates.length === 1) {
        const route = this.createRoute({
          name: meta.name || candidates[0].name,
          description: candidates[0].description,
          location: meta.location || 'Imported',
          difficulty: meta.difficulty || 'moderate',
          coordinates: candidates[0].coordinates,
          tags: meta.tags ?? ['imported', 'kml'],
          source: 'imported',
        });
        return { status: 'success', route };
      }

      return { status: 'selectionRequired', candidates };
    } catch (e) {
      return {
        status: 'error',
        error: 'Failed to parse KML file: ' + (e instanceof Error ? e.message : String(e)),
      };
    }
  }

  /**
   * Create a WaterRoute from a KML candidate selected by the user after a
   * selectionRequired result.
   */
  finalizeKMLImport(
    candidate: KMLImportCandidate,
    meta: {
      name?: string;
      difficulty?: 'easy' | 'moderate' | 'hard';
      location?: string;
      tags?: string[];
    }
  ): WaterRoute {
    return this.createRoute({
      name: meta.name || candidate.name,
      description: candidate.description,
      location: meta.location || 'Imported',
      difficulty: meta.difficulty || 'moderate',
      coordinates: candidate.coordinates,
      tags: meta.tags ?? ['imported', 'kml'],
      source: 'imported',
    });
  }

  /** Find a previously imported route by its originating rownative course id. */
  findRouteByRownativeId(courseId: string): WaterRoute | undefined {
    return this.routes.find((route) => route.source === 'rownative' && route.externalId === courseId);
  }

  importRouteFromRownative(data: RownativeRouteImportData): WaterRoute {
    const derived = rownativeGeometryFields(data);
    return this.createRoute({
      name: data.name,
      description: `Imported from rownative.icu course ${data.id}.`,
      location: data.country,
      difficulty: derived.difficulty,
      coordinates: derived.coordinates,
      distanceKm: derived.distanceKm,
      estimatedTimeMin: derived.estimatedTimeMin,
      tags: derived.tags,
      source: 'rownative',
      externalId: data.id,
      geometrySource: data.geometrySource,
      externalDistanceMeters: data.externalDistanceMeters,
      geometryWarnings: data.geometryWarnings,
      stakeTurns: data.stakeTurns,
    });
  }

  /**
   * #750 VP-27 FR2 — give an imported rownative route a better line without
   * making it a new route. The id, its place in My routes, and anything keyed
   * by the id (the default-route star, best rows) stay; the coordinates,
   * distance, time, difficulty, geometry tags and warnings follow the new line
   * exactly as an import with it would have set them. Returns the route, or
   * undefined when there is no such route.
   */
  replaceRownativeGeometry(
    routeId: string,
    update: Pick<RownativeRouteImportData, 'coordinates' | 'geometrySource' | 'geometryWarnings'>
      & Pick<WaterRoute, 'landCrossings'>,
  ): WaterRoute | undefined {
    // The bundled demo route is pinned (#1203): even though it carries
    // source='rownative' + externalId='142' so the signed-in picker can find it,
    // its geometry is baked into the app and must not be swapped in place.
    if (routeId === DEMO_ROUTE_ID) return undefined;
    const route = this.routes.find((r) => r.id === routeId);
    if (!route || route.source !== 'rownative' || update.coordinates.length < 2) return undefined;
    const status = route.tags.find((t) => t.startsWith('status:'))?.slice('status:'.length);
    const derived = rownativeGeometryFields({
      id: route.externalId ?? route.id,
      name: route.name,
      coordinates: update.coordinates,
      geometrySource: update.geometrySource,
      status,
    });
    route.coordinates = derived.coordinates;
    route.distance = derived.distanceKm;
    route.estimatedTime = derived.estimatedTimeMin;
    route.difficulty = derived.difficulty;
    // Tags the import did not write (a curated or user tag) are kept.
    const generated = (t: string) =>
      t.startsWith(GEOMETRY_SOURCE_TAG_PREFIX) || t === OUTLINE_ONLY_TAG || derived.tags.includes(t);
    route.tags = [...derived.tags, ...route.tags.filter((t) => !generated(t))];
    route.geometrySource = update.geometrySource;
    if (update.geometryWarnings?.length) route.geometryWarnings = update.geometryWarnings;
    else delete route.geometryWarnings;
    // #752 FR1/FR4: only a gate chain can cross land; any other line clears it.
    if (update.landCrossings?.length) route.landCrossings = update.landCrossings;
    else delete route.landCrossings;
    return route;
  }

  updateRoute(id: string, data: Partial<RouteFormData>): WaterRoute | undefined {
    const route = this.routes.find((r) => r.id === id);
    if (!route) return undefined;

    if (data.name) route.name = data.name;
    if (data.description) route.description = data.description;
    if (data.location) route.location = data.location;
    if (data.difficulty) route.difficulty = data.difficulty;
    if (data.coordinates) {
      route.coordinates = data.coordinates;
      route.distance = this.calculateRouteDistance(data.coordinates);
    }
    if (data.tags) route.tags = data.tags;
    if (data.imageUrl) route.imageUrl = data.imageUrl;

    return route;
  }

  deleteRoute(id: string): boolean {
    const index = this.routes.findIndex((r) => r.id === id);
    if (index > -1) {
      this.routes.splice(index, 1);
      return true;
    }
    return false;
  }
}

export const routeService = new RouteService();
