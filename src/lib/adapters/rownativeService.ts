import type { WaterBodyType } from './routeEnrichmentService';
import { waterBodyFromName } from '../utils/waterBodyFromName';
import { OsmWaterwayPathProvider } from './osmWaterwayPathProvider';
import { overpassWaterCache } from './overpassWaterCache';
import { LAND_CROSSING_MIN_M, findLandCrossings, longestLandRunMeters } from './landCrossings';
import type { Coordinate, LandCrossing, WaterRoute } from '../types/index';
import { routeService, type RownativeRouteImportData } from './routeService';
import { DEMO_ROUTE_ID } from '../../data/demoRouteCoordinates';
import {
  resolveCourseGeometry,
  classifyPolygons,
  type RownativeCourseGeometryInput,
  type RownativeCoursePolygon,
  type ResolvedGeometry,
  type WaterwayPathProvider,
} from './rownativeGeometry';
import { withTracedPath } from './rownativeTracedPaths';
import { readBundledIndex, type RownativeBundledCourse } from './rownativeBundledIndex';
import { assetUrl } from '../utils/assetUrl';
import { cachedWaterwayProvider, waterwayPathCache, type WaterwayPathCache } from './waterwayPathCache';
import { bundledWaterwayProvider, landscapeBundleLoader, type LandscapeBundleSource } from './landscapeBundleLoader';

export type { RownativeBundledCourse } from './rownativeBundledIndex';

/**
 * URL of the committed bundled rownative snapshot (#822 phase 1).
 *
 * Wrapped through {@link assetUrl} so the deploy's non-root `BASE_URL`
 * (`/virtualrow/app` in production) is applied automatically — the
 * caller can leave the default alone.
 */
export const bundledRownativeIndexUrl = (): string => assetUrl('/assets/rownative/rownative-index.json');

// Discovery note (issue #46): rownative Worker API exposes /api/courses and related routes,
// but browser CORS restricts origins to rownative.icu/localhost. VirtualRow therefore reads the
// public course data directly from the rownative/courses repository.
const ROWNATIVE_INDEX_URL = 'https://raw.githubusercontent.com/rownative/courses/main/courses/index.json';
const ROWNATIVE_COURSE_BASE_URL = 'https://raw.githubusercontent.com/rownative/courses/main/courses';
/** Course JSON is a few kB in practice; cap well above that but below anything abusive. */
const MAX_COURSE_BYTES = 2 * 1024 * 1024;
/** Shape of a rownative course identifier. Exported so callers validate identically. */
/** The sea: no waterway to follow, and no lookup (#743, #756). */
const SEA_TYPES: ReadonlySet<WaterBodyType> = new Set<WaterBodyType>(['open_water']);
/**
 * Still water: walked too, but the walked line is taken only when the gate
 * chain's straight legs cross land. Course 237 (Head of the Lake, Seattle)
 * runs through the Montlake Cut, and its straight legs put the boat on
 * grass; a regatta course's lanes on open water stay straight.
 */
const STILL_WATER_TYPES: ReadonlySet<WaterBodyType> = new Set<WaterBodyType>(['lake', 'reservoir']);

export const ROWNATIVE_ROUTE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const ROUTE_ID_PATTERN = ROWNATIVE_ROUTE_ID_PATTERN;
const ALLOWED_ROUTE_URL_HOSTS = new Set(['rownative.icu', 'www.rownative.icu']);
/** Query keys a rownative course link might carry the id in. */
const COURSE_URL_ID_PARAM_KEYS = ['rownativeCourseId', 'courseId', 'id'];
/** Path segments that precede a course id in a rownative course link. */
const COURSE_URL_PATH_SEGMENTS = new Set(['course', 'courses', 'route', 'routes']);

/**
 * The requested course is not in the public GitHub mirror.
 *
 * The live site lists more courses than the mirror carries, so a perfectly real
 * id can 404 here. Carries the id so the UI can offer a search-by-name retry.
 */
export class RownativeCourseNotFoundError extends Error {
  readonly courseId: string;
  constructor(message: string, courseId: string) {
    super(message);
    this.name = 'RownativeCourseNotFoundError';
    this.courseId = courseId;
  }
}

interface RownativeCourseIndexEntry {
  id: string;
  name: string;
  country?: string;
  distance_m?: number;
  status?: string;
  /** Upstream marks courses whose file carries a traced `path` (#747 FR4). */
  has_path?: unknown;
}

interface RownativeCourseFile extends RownativeCourseGeometryInput {
  id: string;
  name: string;
  country?: string;
  distance_m?: number;
  status?: string;
  polygons?: RownativeCoursePolygon[];
}

/**
 * #750 VP-27 — what happens to an imported course's line after the import has
 * returned: the waterway lookup starting (`tracing`), a better line replacing
 * the gate chain in place (`replaced`), and the lookup ending either way
 * (`settled`). Keyed by the route's own id.
 */
export type RownativeGeometryEvent =
  | { kind: 'tracing'; routeId: string }
  | { kind: 'replaced'; route: WaterRoute }
  | { kind: 'settled'; routeId: string };

export type GeometryUpdate = Pick<RownativeRouteImportData, 'coordinates' | 'geometrySource' | 'geometryWarnings'>
  & Pick<WaterRoute, 'landCrossings'>;

export interface RownativeImportOptions {
  /**
   * #1574 — a guest's import: the waterway line is read from the course's
   * pre-baked bundle only, never walked live against Overpass.
   */
  readonly bundleOnly?: boolean;
}

/** #1574 — the walk a guest gets: nothing live, so only a bundle's line can land. */
const NO_LIVE_WATERWAY: WaterwayPathProvider = { findPath: async () => null };

export interface RownativeServiceOptions {
  /** Swap a route's line in place (#750 FR2). Defaults to the route catalogue. */
  replaceGeometry?: (routeId: string, update: GeometryUpdate) => WaterRoute | undefined;
  /** Look a route up by its own id, for "Refresh geometry" (#750 FR5). */
  findRoute?: (routeId: string) => WaterRoute | undefined;
  /** Where found waterway paths are kept per course (#750 FR6). */
  pathCache?: WaterwayPathCache;
  /**
   * #1181 — pre-baked landscape bundles: a course's traced centreline is read
   * from its bundle before the waterway is walked live. Off unless given.
   */
  bundles?: LandscapeBundleSource | null;
}

/** #747 FR3: only the refusals of a real line are worth showing a rower. */
const shownWarnings = (warnings: string[]): string[] =>
  warnings.filter((w) => /^(Course path|Attached track) ignored/.test(w));

export interface RownativeCourseSummary {
  id: string;
  name: string;
  country: string;
  distanceMeters: number;
  status?: string | undefined;
  /** #747 FR4 — the course file carries a traced path, so it rows its real shape. */
  hasPath: boolean;
}

/** #747 FR4 — narrow a catalogue search. */
export interface RownativeSearchOptions {
  /** Only courses whose file carries a traced path. */
  tracedOnly?: boolean;
}

/**
 * #752 FR1 — the legs of a gate chain that cross land, judged against the
 * water the lookup already fetched for the course. Undefined when there is
 * none to judge by.
 */
function landCrossingsFor(
  course: RownativeCourseFile,
  chain: Coordinate[],
  provider: WaterwayPathProvider,
): LandCrossing[] | undefined {
  const water = provider.waterAround?.(chain);
  if (!water) return undefined;
  const named = classifyPolygons(course).gates;
  const nameOf = (center: Coordinate, index: number): string =>
    named.find((gate) => gate.center.lat === center.lat && gate.center.lng === center.lng)?.name ?? `Gate ${index + 1}`;
  return findLandCrossings(chain.map((center, i) => ({ name: nameOf(center, i), center })), water) ?? undefined;
}

/**
 * #1744 — whether a walked line runs over land for more than
 * {@link LAND_CROSSING_MIN_M}, judged against the water the walk had. A
 * line with no water to judge it by is trusted, as before.
 */
function walkedLineLeavesWater(geometry: ResolvedGeometry, provider: WaterwayPathProvider): boolean {
  const water = provider.waterAround?.(geometry.gates);
  if (!water) return false;
  return (longestLandRunMeters(geometry.coordinates, water) ?? 0) > LAND_CROSSING_MIN_M;
}

export class RownativeService {
  private courseIndexCache: RownativeCourseSummary[] | null = null;
  private courseIndexPromise: Promise<RownativeCourseSummary[]> | null = null;
  /** #822 phase 1: in-memory cache for the bundled snapshot, keyed by URL. */
  private bundledIndexCache = new Map<string, RownativeBundledCourse[]>();
  private bundledIndexPromises = new Map<string, Promise<RownativeBundledCourse[]>>();
  private readonly fetchImpl: typeof fetch;
  private readonly importRoute: (data: RownativeRouteImportData) => WaterRoute;
  /**
   * OSM waterway provider (issue #194 R-12, enabled by #743).
   *
   * On by default: a gates-only river course is walked along the mapped
   * waterway instead of rowed gate to gate across the land between bends. The
   * provider never throws and answers `null` on open water, a failed request
   * or a doubtful match, so an import falls through to the gate chain exactly
   * as before. Pass `null` to switch it off.
   */
  private readonly osmProvider: WaterwayPathProvider | null;
  private readonly replaceGeometry: (routeId: string, update: GeometryUpdate) => WaterRoute | undefined;
  private readonly findRoute: (routeId: string) => WaterRoute | undefined;
  private readonly pathCache: WaterwayPathCache;
  private readonly bundles: LandscapeBundleSource | null;
  /** #750: lookups running in the background, by route id. */
  private readonly tracing = new Map<string, Promise<void>>();
  /** #750 FR4: lines found while their route was being rowed, by route id. */
  private readonly held = new Map<string, GeometryUpdate>();
  private hold: (routeId: string) => boolean = () => false;
  private readonly geometryListeners = new Set<(event: RownativeGeometryEvent) => void>();

  constructor(
    // Forwarded through an arrow rather than passing `fetch` directly: stored on
    // an instance field and called as `this.fetchImpl(...)`, a bare `fetch`
    // reference is invoked with the service as its receiver, which browsers
    // reject with "Illegal invocation". Injected test doubles are unaffected.
    fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
    importRoute: (data: RownativeRouteImportData) => WaterRoute = (data) => routeService.importRouteFromRownative(data),
    osmProvider: WaterwayPathProvider | null | undefined = undefined,
    options: RownativeServiceOptions = {},
  ) {
    this.fetchImpl = fetchImpl;
    this.importRoute = importRoute;
    this.osmProvider = osmProvider === undefined ? new OsmWaterwayPathProvider(fetchImpl) : osmProvider;
    this.replaceGeometry = options.replaceGeometry ?? ((id, update) => routeService.replaceRownativeGeometry(id, update));
    this.findRoute = options.findRoute ?? ((id) => routeService.getRouteById(id));
    this.pathCache = options.pathCache ?? waterwayPathCache;
    this.bundles = options.bundles ?? null;
  }

  /** Listen for background geometry changes (#750). Returns an unsubscribe. */
  onGeometryEvent(listener: (event: RownativeGeometryEvent) => void): () => void {
    this.geometryListeners.add(listener);
    return () => this.geometryListeners.delete(listener);
  }

  /** Whether the waterway lookup for this route is still running (#750 FR3). */
  isTracing(routeId: string): boolean {
    return this.tracing.has(routeId);
  }

  /** Resolves when this route's background lookup, if any, has finished. */
  geometrySettled(routeId: string): Promise<void> {
    return this.tracing.get(routeId) ?? Promise.resolve();
  }

  /**
   * #750 FR4 — routes whose line must not change yet (the one being rowed).
   * A line found for such a route waits until {@link releaseHeldGeometry}.
   */
  setGeometryHold(hold: (routeId: string) => boolean): void {
    this.hold = hold;
  }

  /** Apply every line that waited for a row to end (#750 FR4). */
  releaseHeldGeometry(): void {
    const waiting = [...this.held];
    this.held.clear();
    for (const [routeId, update] of waiting) this.applyGeometry(routeId, update);
  }

  /**
   * #750 FR5 — look for the waterway again for a route imported on the gate
   * chain (a course imported before #749, or one whose lookup failed). The
   * route keeps its id. Resolves with the route once the lookup has finished,
   * whatever it found, or null when it is not a rownative river course.
   */
  async refreshGeometry(routeId: string): Promise<WaterRoute | null> {
    // The bundled demo route (#1203) carries source='rownative' + externalId='142'
    // so the signed-in picker finds it, but its geometry is pinned at build time
    // and the per-user "Refresh geometry" button does not reach it.
    if (routeId === DEMO_ROUTE_ID) return null;
    const route = this.findRoute(routeId);
    if (!route || route.source !== 'rownative' || !route.externalId) return null;
    const provider = this.providerFor(route.name);
    if (!provider) return null;
    if (!this.tracing.has(routeId)) {
      const detail = await this.fetchCourseDetail(route.externalId);
      this.traceInBackground(routeId, { ...detail, id: detail.id || route.externalId, name: route.name }, provider);
    }
    await this.geometrySettled(routeId);
    return this.findRoute(routeId) ?? null;
  }

  /**
   * Whether a course of this name gets a waterway lookup at all. The sea
   * has no centreline to walk; the course name is the only water signal the
   * mirror gives us (#413).
   */
  private providerFor(name: string): WaterwayPathProvider | null {
    return SEA_TYPES.has(waterBodyFromName(name)) ? null : this.osmProvider;
  }

  private emit(event: RownativeGeometryEvent): void {
    for (const listener of this.geometryListeners) {
      try {
        listener(event);
      } catch {
        // One listener's failure is not the import's.
      }
    }
  }

  /** The walk for one course: its bundle's line (#1181), then the kept path, then live. */
  private waterwayProviderFor(provider: WaterwayPathProvider, courseId: string): WaterwayPathProvider {
    const cached = cachedWaterwayProvider(provider, courseId, this.pathCache);
    return this.bundles ? bundledWaterwayProvider(cached, courseId, this.bundles) : cached;
  }

  private applyGeometry(routeId: string, update: GeometryUpdate): void {
    const route = this.replaceGeometry(routeId, update);
    if (route) this.emit({ kind: 'replaced', route });
  }

  /**
   * #750 FR2 — the waterway lookup the import used to wait for, run after it.
   * Only a line the resolver accepts as map-derived replaces the gate chain;
   * a lookup that fails or finds nothing leaves the route as imported.
   */
  private traceInBackground(routeId: string, course: RownativeCourseFile, provider: WaterwayPathProvider): void {
    if (this.tracing.has(routeId)) return;
    const courseId = course.id;
    const run = (async () => {
      try {
        // One walker for the lookup and the land check: a bundle's water is
        // kept by the walker that answered with the bundle's line.
        const walker = this.waterwayProviderFor(provider, courseId);
        const geometry = await resolveCourseGeometry(course, { osmProvider: walker });
        if (geometry.coordinates.length < 2) return;
        // #1744: a walked line that leaves the water is not rowed.
        if (geometry.source === 'osm-derived' && walkedLineLeavesWater(geometry, walker)) return;
        // Still water keeps its straight lanes unless they cross land, and
        // with no water to judge by.
        if (geometry.source === 'osm-derived' && STILL_WATER_TYPES.has(waterBodyFromName(course.name))) {
          const dry = landCrossingsFor(course, geometry.gates, walker);
          if (!dry?.length) return;
        }
        // #752 FR1: the lookup declined, so the straight lines stand. Say
        // where they cross land, from the water it fetched.
        const landCrossings = geometry.source === 'gate-chain' ? landCrossingsFor(course, geometry.gates, provider) : undefined;
        if (geometry.source !== 'osm-derived' && !landCrossings?.length) return;
        const update: GeometryUpdate = {
          coordinates: geometry.coordinates,
          geometrySource: geometry.source,
          geometryWarnings: shownWarnings(geometry.warnings),
          ...(landCrossings?.length ? { landCrossings } : {}),
        };
        if (this.hold(routeId)) this.held.set(routeId, update);
        else this.applyGeometry(routeId, update);
      } catch {
        // The gate chain the import already gave the route stands.
      } finally {
        this.tracing.delete(routeId);
        this.emit({ kind: 'settled', routeId });
      }
    })();
    this.tracing.set(routeId, run);
    this.emit({ kind: 'tracing', routeId });
  }

  private async fetchJson<T>(url: string): Promise<T> {
    const response = await this.fetchImpl(url);
    if (!response.ok) {
      throw new Error(`Unable to load rownative course data (HTTP ${response.status}). Please try again.`);
    }
    return response.json() as Promise<T>;
  }

  async getCourseIndex(): Promise<RownativeCourseSummary[]> {
    if (this.courseIndexCache) {
      return this.courseIndexCache;
    }
    if (this.courseIndexPromise) {
      return this.courseIndexPromise;
    }

    this.courseIndexPromise = this.fetchJson<RownativeCourseIndexEntry[]>(ROWNATIVE_INDEX_URL)
      .then((raw) => {
        this.courseIndexCache = raw
          .filter((course) => typeof course.id === 'string' && typeof course.name === 'string')
          .map((course) => ({
            id: course.id,
            name: course.name,
            country: course.country ?? 'Unknown',
            distanceMeters: course.distance_m ?? 0,
            status: course.status,
            hasPath: course.has_path === true,
          }));
        return this.courseIndexCache;
      })
      .finally(() => {
        this.courseIndexPromise = null;
      });
    return this.courseIndexPromise;
  }

  /**
   * Load the bundled rownative snapshot shipped as a static asset (#822
   * phase 1, D14). Returns every established course with a valid centre
   * so the Routes screen can render them as map pins without any runtime
   * call to rownative.icu or the public mirror — guests and offline
   * sessions see them too (NFR3).
   *
   * Returns `[]` on any load or parse failure so the map stays usable;
   * the search panel still offers the paste-ID / name-search fallback
   * (`getCourseIndex` / `searchCourses`) for courses that aren't in the
   * snapshot.
   */
  async getBundledIndex(url: string = bundledRownativeIndexUrl()): Promise<RownativeBundledCourse[]> {
    const cached = this.bundledIndexCache.get(url);
    if (cached) return cached;
    const inflight = this.bundledIndexPromises.get(url);
    if (inflight) return inflight;

    const promise = (async () => {
      try {
        const response = await this.fetchImpl(url);
        if (!response.ok) return [];
        const raw = (await response.json()) as unknown;
        return readBundledIndex(raw);
      } catch {
        return [];
      }
    })()
      .then((list) => {
        this.bundledIndexCache.set(url, list);
        return list;
      })
      .finally(() => {
        this.bundledIndexPromises.delete(url);
      });

    this.bundledIndexPromises.set(url, promise);
    return promise;
  }

  async searchCourses(
    query: string,
    limit = 30,
    options: RownativeSearchOptions = {},
  ): Promise<RownativeCourseSummary[]> {
    const allCourses = await this.getCourseIndex();
    const normalized = query.trim().toLowerCase();
    return allCourses
      .filter((course) => !options.tracedOnly || course.hasPath)
      .filter((course) => !normalized || course.name.toLowerCase().includes(normalized))
      .slice(0, limit);
  }

  async importCourse(course: RownativeCourseSummary): Promise<WaterRoute> {
    const detail = await this.fetchCourseDetail(course.id);
    // Summary fields stay as fallbacks for anything the course file omits.
    return this.importCourseDetail(detail, course);
  }

  /**
   * Import a course knowing only its identifier.
   *
   * This is the path the rownative.icu handoff uses: the return leg carries a
   * course id, and the course JSON on the public mirror already contains the
   * name, country, distance and status, so no index lookup is needed.
   */
  /**
   * Turn user input into a course id.
   *
   * Accepts a bare id, or a rownative.icu course link the user copied from the
   * address bar. Pure and synchronous: input is fully validated before anything
   * touches the network.
   *
   * rownative.icu is a client-rendered app whose exact course-path shape can't
   * be confirmed by static fetch, so several plausible shapes are accepted —
   * `/course/<id>`, `/courses/<id>`, `?id=`, `?courseId=` and hash-router
   * equivalents. The bare-id path is shape-independent and always works.
   *
   * @throws Error with a message suitable for display when no id can be found.
   */
  resolveCourseId(input: string): string {
    const trimmed = input.trim();
    if (!trimmed) {
      throw new Error('Enter a rownative course ID or a rownative.icu course link.');
    }

    // Bare id fast path — the pattern excludes '.', '/' and ':', so this can
    // never swallow a URL.
    if (ROUTE_ID_PATTERN.test(trimmed)) return trimmed;

    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      throw new Error('Enter a rownative course ID or a rownative.icu course link.');
    }

    if (url.protocol !== 'https:') {
      throw new Error('Course links must be https:// links on rownative.icu.');
    }
    if (!ALLOWED_ROUTE_URL_HOSTS.has(url.hostname)) {
      throw new Error('Course links must be https:// links on rownative.icu.');
    }

    const fromUrl = this.extractCourseId(url.pathname, url.searchParams);
    if (fromUrl) return fromUrl;

    // Hash-router links: '#/course/5?x=1' — re-parse the fragment as path+query.
    const hash = url.hash.replace(/^#/, '');
    if (hash) {
      const [hashPath, hashQuery] = hash.split('?');
      const fromHash = this.extractCourseId(hashPath!, new URLSearchParams(hashQuery ?? ''));
      if (fromHash) return fromHash;
    }

    throw new Error('Could not find a course ID in that link. Paste the course ID instead.');
  }

  private extractCourseId(pathname: string, params: URLSearchParams): string | null {
    const segments = pathname.split('/').filter(Boolean);
    for (let i = 0; i < segments.length - 1; i++) {
      if (COURSE_URL_PATH_SEGMENTS.has(segments[i]!.toLowerCase()) && ROUTE_ID_PATTERN.test(segments[i + 1]!)) {
        return segments[i + 1]!;
      }
    }
    for (const key of COURSE_URL_ID_PARAM_KEYS) {
      const value = params.get(key);
      if (value && ROUTE_ID_PATTERN.test(value)) return value;
    }
    return null;
  }

  /**
   * Load a course from the public mirror given an id or a course link.
   *
   * The fetch target is a hard-coded constant; user input contributes only a
   * pattern-validated, encoded path segment, so no user-controlled hostname can
   * ever reach `fetch`.
   */
  async importCourseById(rawId: string, options: RownativeImportOptions = {}): Promise<WaterRoute> {
    const id = this.resolveCourseId(rawId);
    const detail = await this.fetchCourseDetail(id);
    return this.importCourseDetail(detail, { id }, options);
  }

  /**
   * #1713 FR1 — import a rownative built course from the file the rower
   * downloaded, as `courseId` (`built-<courseKey>`, from the Worker), so the
   * route finds its private bundle. Nothing is fetched from the mirror; the
   * waterway is walked in the background as for any gates-only course.
   */
  async importBuiltCourse(course: Readonly<Record<string, unknown>>, courseId: string): Promise<WaterRoute> {
    if (typeof course['name'] !== 'string' || !Array.isArray(course['polygons'])) {
      throw new Error('This file is not a rownative course.');
    }
    const detail = { ...course, id: courseId } as unknown as RownativeCourseFile;
    return this.importCourseDetail(detail, { id: courseId });
  }

  /**
   * Load a course's raw geometry without importing it.
   *
   * Still used by callers that want to inspect gate placements without
   * creating a route (smoke pages, tests).
   */
  async fetchCourseGeometry(rawId: string): Promise<RownativeCourseGeometryInput> {
    return this.fetchCourseDetail(this.resolveCourseId(rawId));
  }

  private async fetchCourseDetail(courseId: string): Promise<RownativeCourseFile> {
    const url = `${ROWNATIVE_COURSE_BASE_URL}/${encodeURIComponent(courseId)}.json`;
    const response = await this.fetchImpl(url);

    if (response.status === 404) {
      throw new RownativeCourseNotFoundError(
        `Course ${courseId} isn't in the public mirror yet. `
        + 'The GitHub mirror lags the live rownative.icu site — roughly a third of live courses '
        + 'are not mirrored — so this course may exist on rownative.icu but not be available here yet. '
        + 'Try searching by name, or check back after the mirror updates.',
        courseId,
      );
    }
    if (!response.ok) {
      throw new Error(`Unable to load rownative course data (HTTP ${response.status}). Please try again.`);
    }

    const body = await response.text();
    if (new TextEncoder().encode(body).length > MAX_COURSE_BYTES) {
      throw new Error(`Course ${courseId} data is too large to import.`);
    }

    let detail: RownativeCourseFile;
    try {
      detail = JSON.parse(body) as RownativeCourseFile;
    } catch {
      throw new Error(`Course ${courseId} data is malformed.`);
    }
    if (typeof detail?.id !== 'string' || typeof detail?.name !== 'string') {
      throw new Error(`Course ${courseId} data is malformed.`);
    }
    return detail;
  }

  /**
   * Turn a fetched course file into a route.
   *
   * The polyline comes from `resolveCourseGeometry`, which prefers a track the
   * user has attached to this course id, then a traced polygon in the file
   * itself, then map-derived geometry, and only then the gate chain that made
   * every rownative course render as straight lines (issue #194).
   */
  private async importCourseDetail(
    detail: RownativeCourseFile,
    fallback: { id: string; name?: string; country?: string; distanceMeters?: number; status?: string | undefined },
    options: RownativeImportOptions = {},
  ): Promise<WaterRoute> {
    const courseId = detail.id || fallback.id;
    const name = detail.name || fallback.name || `Course ${fallback.id}`;

    // #1567: a course whose file has no path may have a traced sea line here.
    const course: RownativeCourseFile = withTracedPath({ ...detail, id: courseId, name });
    // #750 FR1: the import no longer waits for the waterway lookup, which can
    // take half a minute; the course is in My routes on its gate chain (or
    // its own line) at once, and the lookup refines it in the background.
    const geometry = await resolveCourseGeometry(course, {
      osmProvider: null,
    });

    if (geometry.coordinates.length < 2) {
      throw new Error(`Course ${name} (${fallback.id}) has insufficient coordinate data. At least 2 coordinate points are required.`);
    }

    const route = this.importRoute({
      id: courseId,
      name,
      country: detail.country || fallback.country || 'Unknown',
      coordinates: geometry.coordinates,
      geometrySource: geometry.source,
      geometryWarnings: shownWarnings(geometry.warnings),
      externalDistanceMeters: detail.distance_m ?? fallback.distanceMeters,
      status: detail.status ?? fallback.status,
      stakeTurns: geometry.stakeTurns,
    });

    const walker = this.providerFor(name);
    // #1574 — a guest's course takes its line from its bundle or keeps the gate chain.
    const provider = walker && options.bundleOnly ? NO_LIVE_WATERWAY : walker;
    if (provider && geometry.source === 'gate-chain') this.traceInBackground(route.id, course, provider);
    return route;
  }
}

/**
 * The app's service. Its waterway walk shares the Overpass water answers with
 * `routeEnrichmentService`, so a course imported then rowed asks once (#752 FR3).
 */
export const rownativeService = new RownativeService(
  undefined,
  undefined,
  new OsmWaterwayPathProvider((input, init) => globalThis.fetch(input, init), { waterCache: overpassWaterCache }),
  { bundles: landscapeBundleLoader },
);
