/**
 * The route catalogue store (#542 P1, Routes screen).
 *
 * A Svelte-runes port of the route-catalogue state App.tsx held at the top of
 * the component: the loaded routes, the difficulty filter and its derived
 * `filteredRoutes` / `dimmedRouteIds`, the selected route and its enrichment,
 * the drawer open/closed state, and the file-import panel. The default-route
 * feature is gone — see #955.
 *
 * It is cross-screen state — the Routes screen selects a route and the Row
 * screen rows it — so it is provided once in the app shell (`+layout.svelte`)
 * and read from both routes via {@link routesContext}. Services are injected
 * (defaulting to the production bundle) so a test can supply stubs, mirroring
 * `AuthStore`.
 *
 * Enrichment is not a rune-tracked effect here: App.tsx ran it from a
 * `useEffect([selectedRoute])`, and the store reproduces that by enriching from
 * the one place the selection is assigned (`#select`), which keeps the loading
 * map in step without an `$effect.root`.
 */
import type { Services } from '../ports';
import type { WaterRoute } from '../types/index';
import type { EnrichmentPhase, RouteEnrichmentData } from '../adapters/routeEnrichmentService';
import { keepLandedLandscape, publishLandscapeTelemetry, type Landscape } from '../adapters/landscapeService';
import type { RownativeGeometryEvent } from '../adapters/rownativeService';
import { OUTLINE_ONLY_TAG } from '../adapters/routeService';
import { defaultServices } from './services';
import { normalizeGeometrySource } from '../utils/geometryProvenance';
import { waterBodyFromName } from '../utils/waterBodyFromName';
import { testSeamsEnabled } from '../deployEnv';

// The bundled demo route, selected when nothing else resolves.
import { DEMO_ROUTE_ID } from '../../data/demoRouteCoordinates';
import { deserializeLandscapeRecord, loadDemoLandscapeRecord, loadDemoRouteEnrichmentInputs } from '../adapters/demoRouteBundle';
import { Either } from 'effect';
import { coordinatesKey } from '../adapters/landscapeBundle';
import { courseBuildingsIn, courseBuildingStretches } from '../adapters/courseBuildings';
import { terrainCliffs, terrainElevation } from '../adapters/terrainGrid';
import { runEither } from '../entry/runEffect';

type DifficultyFilter = 'all' | 'easy' | 'moderate' | 'hard';

/** Provenance of a route's geometry, for the badge (ported from App.tsx). */
export function routeGeometrySource(
  route: WaterRoute,
  hasAttachedTrack: (courseId: string) => boolean = () => false,
): WaterRoute['geometrySource'] {
  // #747: a rownative `track` with nothing attached is the course's own path.
  // #1202: the attach flow is gone, so there is nothing attached any more;
  // the parameter is kept so existing call sites and tests continue to work.
  if (route.geometrySource) return normalizeGeometrySource(route, hasAttachedTrack);
  return route.tags?.includes(OUTLINE_ONLY_TAG) ? 'gate-chain' : undefined;
}

/**
 * #750 FR5 — whether a route can be offered "Refresh geometry": a rownative
 * course still on its gate chain, on water with a centreline to follow (not a
 * lake, reservoir or the sea, which the lookup skips).
 */
export function canRefreshGeometry(route: WaterRoute): boolean {
  return (
    route.source === 'rownative' &&
    // #1203: the bundled demo's line is pinned (refreshGeometry declines it).
    route.id !== DEMO_ROUTE_ID &&
    !!route.externalId &&
    routeGeometrySource(route) === 'gate-chain' &&
    !(['lake', 'reservoir', 'open_water'] as const).includes(
      waterBodyFromName(route.name) as 'lake' | 'reservoir' | 'open_water',
    )
  );
}

/** Where the courses already offered a refresh are remembered (#750 FR5). */
const REFRESH_OFFERED_KEY = 'virtualrow:geometry-refresh-offered';

const readOffered = (): Set<string> => {
  try {
    const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(REFRESH_OFFERED_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : []);
  } catch {
    return new Set();
  }
};

/** The rownative sync status encoded in a route's tags, if any (App.tsx). */
export function extractRouteStatus(tags: string[] | undefined): string | undefined {
  return tags?.find((t) => t.startsWith('status:'))?.replace('status:', '');
}

/** #741 FR5 — what the Row screen says while a route's map data loads. */
export const enrichmentStatusCopy = (phase: 'water' | 'scenery' | undefined): string =>
  phase === 'water'
    ? 'Reading the water…'
    : phase === 'scenery'
      ? 'Dressing the banks…'
      : 'Loading route data…';

/** Runs `cb` when the browser is idle; returns a cancel. Injected in tests. */
export type IdleSchedule = (cb: () => void) => () => void;

/** #741 FR6 — idle time, or a short timer where `requestIdleCallback` is missing. */
export const scheduleIdle: IdleSchedule = (cb) => {
  const w = typeof window !== 'undefined' ? window : undefined;
  if (w && typeof w.requestIdleCallback === 'function') {
    const id = w.requestIdleCallback(() => cb(), { timeout: 5_000 });
    return () => w.cancelIdleCallback(id);
  }
  const id = setTimeout(cb, 500);
  return () => clearTimeout(id);
};

/** #1574 — a rownative catalogue course, which may have a pre-baked bundle. */
const isCatalogueCourse = (route: WaterRoute): boolean => route.source === 'rownative' && !!route.externalId;

export class RoutesStore {
  #routeService: Services['routeService'];
  #enrichment: Services['routeEnrichmentService'];
  #rownative: Services['rownativeService'] | undefined;
  #landscape: Services['landscapeService'];
  #bundles: Services['landscapeBundles'];
  #terrainGrids: Services['terrainGrids'];
  #courseBuildings: Services['courseBuildings'];

  /** #750 FR4 — a row is in progress on the selected route. */
  #rowing = false;

  /** Whether an athlete is signed in: only they need a route's map data. */
  #signedIn = false;

  /** #741 FR6 — bumped to stop a running prefetch. */
  #prefetchGeneration = 0;

  /** Set once the opening route has been chosen, so an import or a later load
   *  does not snap the selection back (App.tsx `hasPreselectedRef`). */
  #hasPreselected = false;

  routes = $state<WaterRoute[]>([]);
  selectedRoute = $state<WaterRoute | null>(null);
  difficultyFilter = $state<DifficultyFilter>('all');
  routeEnrichments = $state<Record<string, RouteEnrichmentData>>({});
  routeEnrichmentLoading = $state<Record<string, boolean>>({});
  /**
   * #762 — each route's landscape out to 2 km, once loaded. Raw state: the
   * grids and outlines are large and are replaced whole, never edited.
   */
  routeLandscapes = $state.raw<Record<string, Landscape>>({});
  #landscapeRequested = new Set<string>();
  /** #1181 — routes waiting for their bundle's waterway line before their map data. */
  #awaitingLine = new Set<string>();
  /** #1181 — routes (by id and line) whose chunked bundle has been streamed in. */
  #streamed = new Set<string>();
  /** #741 FR5 — which part of a loading route's map data is being read. */
  routeEnrichmentPhase = $state<Record<string, 'water' | 'scenery'>>({});
  /** #750 FR3 — routes whose waterway is being traced in the background. */
  routeTracing = $state<Record<string, boolean>>({});
  /** #750 FR5 — courses already offered "Refresh geometry", so the offer shows once. */
  refreshOffered = $state<Set<string>>(readOffered());

  // #1202: the generic file-import panel (GPX/KML/GeoJSON) was removed.
  // Routes now come from rownative.icu, the demo route or a deep link.
  /** Kept for compat with code that may still read it; rownative sets it on failure. */
  importError = $state<string | null>(null);

  // The Routes screen is map-primary and the catalogue slides in from the side
  // (#505 D6-c): open by default on ≥900px, closed on narrower screens.
  routesDrawerOpen = $state<boolean>(
    typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(min-width: 900px)').matches,
  );

  constructor(services: Services = defaultServices) {
    this.#routeService = services.routeService;
    this.#enrichment = services.routeEnrichmentService;
    this.#rownative = services.rownativeService;
    this.#landscape = services.landscapeService;
    this.#bundles = services.landscapeBundles;
    this.#terrainGrids = services.terrainGrids;
    this.#courseBuildings = services.courseBuildings;
    this.#rownative?.setGeometryHold?.((routeId) => this.#rowing && this.selectedRoute?.id === routeId);
    this.#rownative?.onGeometryEvent?.((event) => this.#onGeometryEvent(event));
    if (testSeamsEnabled()) window.__ROUTE_MAP_DATA_PENDING = () => this.mapDataPending();
  }

  /**
   * What the selected route's map data still waits on: its line being traced,
   * its enrichment loading, and the chunk streams of a long course (#1181).
   * The gfx lab starts the ride at 0, so the scene attaches once with all of
   * it; test mode does not rebuild when it lands late (#753 FR5).
   */
  mapDataPending(): number {
    const id = this.selectedRoute?.id;
    const tracing = id !== undefined && (this.#awaitingLine.has(id) || this.#rownative?.isTracing?.(id) === true);
    const enriching = id !== undefined && this.routeEnrichmentLoading[id] === true;
    return this.#chunkStreams + (tracing ? 1 : 0) + (enriching ? 1 : 0);
  }

  /**
   * #750 FR4 — follow the row. While one is in progress a better line for the
   * route being rowed waits, so the course never moves under the boat; it is
   * applied when the row ends.
   */
  setRowInProgress(active: boolean): void {
    if (active === this.#rowing) return;
    this.#rowing = active;
    if (!active) this.#rownative?.releaseHeldGeometry?.();
  }

  /** #750 FR5 — look for the waterway again for a gate-chain rownative route. */
  refreshGeometry(route: WaterRoute): Promise<WaterRoute | null> {
    this.dismissRefreshOffer(route);
    return this.#rownative?.refreshGeometry?.(route.id).catch(() => null) ?? Promise.resolve(null);
  }

  /** #750 FR5 — whether this route's card still shows the one-time offer. */
  showsRefreshOffer(route: WaterRoute): boolean {
    return canRefreshGeometry(route) && !this.routeTracing[route.id] && !this.refreshOffered.has(route.externalId ?? route.id);
  }

  /** Stop offering the refresh on this course (taken up, or "Not now"). */
  dismissRefreshOffer(route: WaterRoute): void {
    const key = route.externalId ?? route.id;
    if (this.refreshOffered.has(key)) return;
    this.refreshOffered = new Set([...this.refreshOffered, key]);
    try {
      window.localStorage.setItem(REFRESH_OFFERED_KEY, JSON.stringify([...this.refreshOffered]));
    } catch {
      // The offer may come back after a reload; that is all.
    }
  }

  #onGeometryEvent(event: RownativeGeometryEvent): void {
    if (event.kind === 'tracing' || event.kind === 'settled') {
      this.routeTracing = { ...this.routeTracing, [event.routeId]: event.kind === 'tracing' };
      return;
    }
    // The route was changed in place: same id, same place in the list.
    const route = event.route;
    this.routes = this.#routeService.getAllRoutes();
    // #750 FR7 — its water and banks were read along the old line.
    this.#enrichment.clearCache?.(route.id);
    const rest = { ...this.routeEnrichments };
    delete rest[route.id];
    this.routeEnrichments = rest;
    if (this.selectedRoute?.id === route.id) this.#select(route);
  }

  /** Load the catalogue (App.tsx's mount effect: `routeService.getAllRoutes()`). */
  load(): void {
    this.routes = this.#routeService.getAllRoutes();
  }

  /**
   * #955 D6 / FR10 — Charles (the bundled demo) is hidden from the
   * signed-in catalogue; it stays visible for signed-out guests, where it
   * is the demo route with no external map data.
   */
  readonly listableRoutes = $derived.by(() =>
    this.isSignedIn ? this.routes.filter((r) => r.id !== DEMO_ROUTE_ID) : this.routes,
  );

  readonly filteredRoutes = $derived.by(() => {
    const byDifficulty =
      this.difficultyFilter === 'all'
        ? this.listableRoutes
        : this.listableRoutes.filter((r) => r.difficulty === this.difficultyFilter);
    // distanceMin/Max were a fixed 0..100 km window in App.tsx; kept so the set
    // matches exactly.
    return byDifficulty.filter((r) => r.distance >= 0 && r.distance <= 100);
  });

  // #505 D7-c: the overview map shows every pin and dims the ones filtered out.
  readonly dimmedRouteIds = $derived.by(() => {
    const kept = new Set(this.filteredRoutes.map((r) => r.id));
    const dimmed = new Set<string>();
    for (const r of this.routes) if (!kept.has(r.id)) dimmed.add(r.id);
    return dimmed;
  });

  /**
   * Opening behaviour (#955):
   *   - A signed-out guest lands on Charles (the demo route, no external
   *     map data).
   *   - A signed-in athlete gets NO auto-selection (FR11); with no
   *     `selectedRoute` the shell sends `/` to the Routes map
   *     (`landingRedirect.ts`).
   *
   * Idempotent for the opening selection so a late `auth.user` resolution
   * doesn't snap it. Live for the sign-in / sign-out branch so Charles
   * is dropped the moment the athlete signs in with no other route chosen,
   * and restored the moment they sign out.
   */
  syncDefaults(userId: string | null, authLoading: boolean): void {
    if (this.routes.length === 0 || authLoading) return;
    this.setAthlete(userId);

    const signedIn = !!userId;
    if (this.#hasPreselected) {
      // Sign-out with no explicit selection should fall back to Charles.
      // Sign-in with Charles still selected should clear the selection so
      // the signed-in rower is sent to the Routes map to choose one.
      if (!signedIn && !this.selectedRoute) {
        this.#select(this.routes.find((r) => r.id === DEMO_ROUTE_ID) ?? null);
      } else if (signedIn && this.selectedRoute?.id === DEMO_ROUTE_ID) {
        this.#select(null);
      }
      return;
    }

    if (!signedIn) {
      this.#select(this.routes.find((r) => r.id === DEMO_ROUTE_ID) ?? null);
    }
    // Signed in: no auto-selection (FR11). The "/" screen shows the CTA.
    this.#hasPreselected = true;
  }

  /**
   * Follow sign-in. The maintainer, 2026-11-23: the demo route and a guest need no
   * external map data, so only a signed-in athlete's non-demo routes ask
   * Overpass and Open-Meteo. Signing in brings the selected route's data in.
   */
  setAthlete(userId: string | null): void {
    const signedIn = !!userId;
    if (signedIn === this.#signedIn) return;
    this.#signedIn = signedIn;
    this.isSignedIn = signedIn;
    if (signedIn && this.selectedRoute) this.#enrich(this.selectedRoute);
  }

  /** Exposed mirror of `#signedIn` for callers that need the auth branch. */
  isSignedIn = $state(false);

  /**
   * #762 — load the route's landscape once per visit, in the background. The
   * same rule as the enrichment: the demo for everyone, other routes when signed in.
   */
  #loadLandscape(route: WaterRoute): void {
    if (!this.#landscape || !this.#needsMapData(route)) return;
    const coordinates = route.coordinates ?? [];
    const key = `${route.id}:${coordinates.length}`;
    if (coordinates.length < 2 || this.#landscapeRequested.has(key)) return;
    this.#landscapeRequested.add(key);
    const port = this.#landscape;
    // #1203 — the demo's terrain, land cover and skyline come from its bundle,
    // never the network.
    // #1181 — a catalogue course's from its pre-baked bundle, when it was
    // baked from this line; layers the bundle lacks are asked for live.
    const bundles = this.#bundles;
    const courseId = route.source === 'rownative' ? route.externalId : undefined;
    // #1574 — a guest's landscape is the bundle's alone: missing layers stay out.
    // #1574 — a guest's landscape is the bundle's alone: missing layers stay out.
    const load = (options?: Parameters<typeof port.load>[1]) => {
      if (!this.#signedIn) return port.load(coordinates, { ...options, offline: true });
      return options ? port.load(coordinates, options) : port.load(coordinates);
    };
    const loading =
      route.id === DEMO_ROUTE_ID
        ? Promise.all([loadDemoLandscapeRecord(), loadDemoRouteEnrichmentInputs(coordinates)]).then(([record, inputs]) =>
            // The scenery file carries the parks a record baked before them lacks.
            port.load(coordinates, { offline: true, record, ...(inputs ? { sceneryElements: inputs.scenery } : {}) }))
        : bundles && courseId
          ? bundles.load(courseId).then(({ bundle }) =>
              bundle?.landscape && bundle.coordinatesKey === coordinatesKey(coordinates)
                ? load({ record: deserializeLandscapeRecord(bundle.landscape), bundled: true, sceneryElements: bundle.scenery })
                : load(),
            )
          : load();
    // A reload for a new line (the waterway walk) that gets nothing keeps the
    // landscape that landed, moved to the new line (keepLandedLandscape).
    const grids = this.#terrainGrids;
    const terrain = grids && courseId ? runEither(grids.load(courseId)).then(Either.getOrNull) : Promise.resolve(null);
    const seen = this.#courseBuildings && courseId ? runEither(this.#courseBuildings.load(courseId)).then(Either.getOrNull) : Promise.resolve(null);
    void Promise.all([loading, terrain, seen]).then(([landscape, file, houses]) => {
      const landed = keepLandedLandscape(this.routeLandscapes[route.id], landscape);
      const grid = file && landed.origin ? terrainElevation(file, landed.origin, coordinates) : null;
      const landscaped = file && landed.origin && grid ? { ...landed, terrain: grid, cliffs: terrainCliffs(file, landed.origin) ?? undefined } : landed;
      // Seen from this line, and no other: another trace passes other gaps.
      const kept = houses && landed.origin && houses.coordinatesKey === coordinatesKey(coordinates) ? { ...landscaped, buildings: courseBuildingsIn(houses, landed.origin), buildingStretches: courseBuildingStretches(houses) ?? undefined } : landscaped;
      // The service reported the empty answer; report what is kept and drawn.
      if (landed !== landscape) publishLandscapeTelemetry(kept);
      this.routeLandscapes = { ...this.routeLandscapes, [route.id]: kept };
    });
  }

  /**
   * Whether `route` is dressed from OSM.
   *
   * #1203 — the bundled Charles demo route reads its OSM water, buildings and
   * elevation from same-origin assets baked by `.github/workflows/osm-fixtures.yml`.
   * Enrichment for it is safe for every visitor, signed-in or guest, and
   * necessary so it renders the same as the signed-in rownative 142. Every
   * other route still needs the user to be signed in, which is the only state
   * that reaches the enrichment network path.
   */
  #needsMapData(route: WaterRoute): boolean {
    if (route.id === DEMO_ROUTE_ID) return true;
    // #1574 D1-a — a guest rows any catalogue course from its pre-baked
    // bundle; `#enrichOptions` keeps that read off the network.
    return this.#signedIn || isCatalogueCourse(route);
  }

  /** #1574 — a guest's map data comes from bundles only, never Overpass or Open-Meteo. */
  #enrichRoute(route: WaterRoute, onPhase?: (phase: EnrichmentPhase) => void): Promise<RouteEnrichmentData> {
    return this.#signedIn
      ? this.#enrichment.enrichRoute(route, onPhase)
      : this.#enrichment.enrichRoute(route, onPhase, { bundleOnly: true });
  }

  /**
   * #1629 FR1 — the fixed scene the Auto device check measures: the bundled
   * Charles demo, whose map data is same-origin for every visitor.
   */
  probeSceneRoute(): WaterRoute | null {
    return this.routes.find((r) => r.id === DEMO_ROUTE_ID) ?? null;
  }

  /** #1629 — bring the device check's scene's map data in, without selecting it. */
  prepareProbeScene(): void {
    const route = this.probeSceneRoute();
    if (route) this.#enrich(route);
  }

  /** An explicit choice from the catalogue; navigation to the Row screen is the caller's job. */
  selectRoute(route: WaterRoute): void {
    this.#hasPreselected = true;
    this.#select(route);
  }

  /**
   * Test seam (#1202): load a synthetic course from GeoJSON-order `[lng, lat]`
   * pairs and select it. The long-route e2e specs used the file upload for
   * this; the layout exposes it as `__TEST_LOAD_ROUTE` under test seams only.
   */
  loadTestRoute(name: string, lngLat: readonly (readonly number[])[]): WaterRoute {
    const coordinates = lngLat.map(([lng = Number.NaN, lat = Number.NaN]) => ({ lat, lng }));
    if (coordinates.length < 2) throw new Error('A test route needs at least two points.');
    const route = this.#routeService.createRoute({
      name,
      description: name,
      location: 'Test',
      difficulty: 'moderate',
      coordinates,
      tags: ['test'],
    });
    this.routeImported(route);
    return route;
  }

  /** A freshly imported or deep-linked course (App.tsx `handleRouteImported`). */
  routeImported(route: WaterRoute): void {
    this.routes = this.#routeService.getAllRoutes();
    this.#hasPreselected = true;
    this.#select(route);
  }

  readonly selectedRouteEnrichmentLoading = $derived(
    this.selectedRoute ? !!this.routeEnrichmentLoading[this.selectedRoute.id] : false,
  );

  /** Assign the selection and bring its enrichment in (App.tsx's enrichment
   *  effect, driven from the assignment rather than a rune-tracked effect). */
  #select(route: WaterRoute | null | undefined): void {
    this.selectedRoute = route ?? null;
    if (route) this.#enrich(route);
    this.#publishSelectedRouteForTests();
  }

  /**
   * #1181 — a just-imported catalogue course is still on its straight gate
   * chain while its waterway is walked. When the course has a bundle with a
   * traced line, that walk ends at once on the bundle's line, so read the
   * map data for that line instead of asking Overpass about the gate chain
   * first. True when the enrichment waits; it runs when the walk settles.
   */
  #awaitBundledLine(route: WaterRoute): boolean {
    const rownative = this.#rownative;
    const bundles = this.#bundles;
    const courseId = route.source === 'rownative' ? route.externalId : undefined;
    if (!rownative?.isTracing?.(route.id) || !bundles || !courseId) return false;
    if (this.#awaitingLine.has(route.id)) return true;
    this.#awaitingLine.add(route.id);
    void bundles
      .load(courseId)
      .then(async ({ bundle }) => {
        if (bundle?.waterway) await rownative.geometrySettled?.(route.id);
      })
      .catch(() => undefined)
      .finally(() => {
        this.#awaitingLine.delete(route.id);
        // The line may have been replaced meanwhile: read the route as it is now.
        const current = this.#routeService.getRouteById(route.id);
        if (current && this.selectedRoute?.id === route.id) this.#enrich(current, true);
      });
    return true;
  }

  /**
   * #1181 — a course over 20 km is drawn first with the 5 km of its bundle
   * that came with it; the rest streams in, one chunk at a time, and the
   * scenery is read again once it is all here. The scene then swaps with
   * the #741 FR5 cross-fade. Once per route and line.
   */
  #streamChunks(route: WaterRoute, enrichment: RouteEnrichmentData): void {
    const bundles = this.#bundles;
    const courseId = route.source === 'rownative' ? route.externalId : undefined;
    if (!enrichment.bundleChunksPending || !bundles?.loadAllChunks || !courseId) return;
    const key = `${route.id}|${coordinatesKey(route.coordinates ?? [])}`;
    if (this.#streamed.has(key)) return;
    this.#streamed.add(key);
    this.#countChunkStream(1);
    void bundles
      .load(courseId)
      .then(async ({ bundle }) => {
        if (!bundle) return;
        await bundles.loadAllChunks?.(bundle);
        const sent = this.#lineOf(route);
        if (this.#lineChanged(route, sent)) return;
        const full = await this.#enrichRoute(route);
        if (this.#lineChanged(route, sent)) return;
        this.#hold(route, full, sent);
      })
      .catch(() => undefined)
      .finally(() => this.#countChunkStream(-1));
  }

  /** Chunk streams still open, for {@link mapDataPending}. */
  #chunkStreams = 0;
  #countChunkStream(step: 1 | -1): void {
    this.#chunkStreams += step;
  }

  /** The key of the line map data is read for: take it when the request is sent. */
  #lineOf(route: WaterRoute): string {
    return coordinatesKey(route.coordinates ?? []);
  }

  /**
   * #1181 — whether the route's line was replaced since the request for
   * `sentLine` went out, so map data read along the old line must not land
   * on the new one. Compared by key, not by the route object: the line is
   * replaced in place, so the object read then already carries the new one
   * (#753 FR5: the gate chain's answer landed as the traced line's).
   */
  #lineChanged(route: WaterRoute, sentLine: string): boolean {
    const current = this.#routeService.getRouteById(route.id);
    if (!current?.coordinates) return false;
    return coordinatesKey(current.coordinates) !== sentLine;
  }

  /** Playwright reads `window.__SELECTED_ROUTE` to verify an attach / remove
   *  (`rownative-track-attach.spec.ts`), the course badge (#206), and the
   *  card's distance against the engine's own total. App.tsx did this from a
   *  `useEffect([selectedRoute])`; the store does it from the one assignment
   *  point. Never set outside Playwright. */
  #publishSelectedRouteForTests(): void {
    if (!testSeamsEnabled()) return;
    const route = this.selectedRoute;
    window.__SELECTED_ROUTE = route
      ? {
          id: route.id,
          name: route.name,
          distanceKm: route.distance,
          geometrySource: route.geometrySource,
          externalDistanceMeters: route.externalDistanceMeters,
        }
      : undefined;
  }

  /**
   * #753 FR5 — the line each held enrichment was made for. Enriching a route
   * again (a re-select, its line settling) read the cache's copy of the data
   * already held and wrote it: a new object, so the engine route changed and
   * the scene rebuilt a second time for nothing.
   */
  #heldLine = new Map<string, string>();
  #hold(route: WaterRoute, enrichment: RouteEnrichmentData, line: string): void {
    this.#heldLine.set(route.id, line);
    this.routeEnrichments = { ...this.routeEnrichments, [route.id]: enrichment };
  }

  #enrich(route: WaterRoute, lineSettled = false): void {
    if (!this.#needsMapData(route)) return;
    if (!lineSettled && this.#awaitBundledLine(route)) return;
    this.#loadLandscape(route);
    const cached = this.#enrichment.readCached(route.id);
    const sent = this.#lineOf(route);
    const holdsThisLine = !!this.routeEnrichments[route.id] && this.#heldLine.get(route.id) === sent;
    if (cached.data && !holdsThisLine) this.#hold(route, cached.data, sent);
    if (cached.data && !cached.stale) {
      this.routeEnrichmentLoading = { ...this.routeEnrichmentLoading, [route.id]: false };
      return;
    }
    this.routeEnrichmentLoading = { ...this.routeEnrichmentLoading, [route.id]: true };
    void this.#enrichRoute(route, (phase) => {
      this.routeEnrichmentPhase = { ...this.routeEnrichmentPhase, [route.id]: phase };
    })
      .then((enrichment) => {
        if (this.#lineChanged(route, sent)) return;
        this.#hold(route, enrichment, sent);
        this.#streamChunks(route, enrichment);
      })
      .finally(() => {
        this.routeEnrichmentLoading = { ...this.routeEnrichmentLoading, [route.id]: false };
      });
  }

  /**
   * #1181 FR4 — retry a route's enrichment after the live pipeline landed a
   * fallback result. Re-runs `enrichRoute` so Overpass and Open-Meteo are
   * tried again; a synthetic fallback was never written to the cache, so a
   * second try meets no stale real data. Safe to call while a request is
   * already in flight — the service's inflight guard shares the one answer.
   */
  retryEnrichment(route: WaterRoute): void {
    if (!this.#needsMapData(route)) return;
    // #1181 (maintainer, D6: "retry bundle") — ask for the course's bundle again
    // too, and reload the landscape from whatever answers.
    if (route.source === 'rownative' && route.externalId) this.#bundles?.forget(route.externalId);
    for (const key of [...this.#streamed]) if (key.startsWith(`${route.id}|`)) this.#streamed.delete(key);
    this.#landscapeRequested.delete(`${route.id}:${route.coordinates?.length ?? 0}`);
    this.#loadLandscape(route);
    const sent = this.#lineOf(route);
    this.routeEnrichmentLoading = { ...this.routeEnrichmentLoading, [route.id]: true };
    void this.#enrichRoute(route, (phase) => {
      this.routeEnrichmentPhase = { ...this.routeEnrichmentPhase, [route.id]: phase };
    })
      .then((enrichment) => {
        if (this.#lineChanged(route, sent)) return;
        this.#hold(route, enrichment, sent);
        this.#streamChunks(route, enrichment);
      })
      .finally(() => {
        this.routeEnrichmentLoading = { ...this.routeEnrichmentLoading, [route.id]: false };
      });
  }

  /**
   * #741 VP-21 FR6 — bring in the enrichment for every route in My routes,
   * so a route opened later starts with its real water and banks. One route
   * at a time and only in idle time (Overpass asks clients for one request
   * at a time), never alongside the selected route's own enrichment, and
   * skipping routes the 7-day cache already holds. Resolves when done or
   * cancelled; a failure on one route moves on to the next.
   */
  async prefetchEnrichments(schedule: IdleSchedule = scheduleIdle): Promise<void> {
    const mine = (this.#prefetchGeneration += 1);
    const alive = (): boolean => mine === this.#prefetchGeneration;
    const idle = (): Promise<void> => new Promise((resolve) => schedule(resolve));
    for (const route of [...this.routes]) {
      do {
        await idle();
        if (!alive()) return;
      } while (Object.values(this.routeEnrichmentLoading).some(Boolean));
      if (route.id === DEMO_ROUTE_ID || this.routeEnrichments[route.id]) continue;
      // #1181 — a course whose waterway is still being walked is about to get
      // a new line; its map data is read for that line once it lands.
      if (this.#awaitingLine.has(route.id) || this.#rownative?.isTracing?.(route.id)) continue;
      const cached = this.#enrichment.readCached(route.id);
      if (cached.data && !cached.stale) continue;
      try {
        const sent = this.#lineOf(route);
        const enrichment = await this.#enrichRoute(route);
        if (!alive()) return;
        if (this.#lineChanged(route, sent)) continue;
        this.#hold(route, enrichment, sent);
      } catch {
        // The selection re-tries this route if it is opened; move on.
      }
    }
  }

  /** Stop a running `prefetchEnrichments` (sign-out, teardown). */
  cancelPrefetch(): void {
    this.#prefetchGeneration += 1;
  }

}
