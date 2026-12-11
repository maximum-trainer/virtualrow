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
 * Enrichment is not a reactive effect here: App.tsx ran it from a
 * `useEffect([selectedRoute])`, and the store reproduces that by enriching from
 * the one place the selection is assigned (`#select`), which keeps the loading
 * map in step without an `$effect.root`.
 */
import type { Services } from '../ports';
import type { WaterRoute } from '../types/index';
import type { RouteEnrichmentData } from '../adapters/routeEnrichmentService';
import type { Landscape } from '../adapters/landscapeService';
import type { RownativeGeometryEvent } from '../adapters/rownativeService';
import { OUTLINE_ONLY_TAG } from '../adapters/routeService';
import { TrackParseError, detectTrackFormat } from '../utils/trackParsers';
import { defaultServices } from './services';
import { trackAttachmentStore } from '../adapters/trackAttachmentStore';
import { normalizeGeometrySource } from '../utils/geometryProvenance';
import { waterBodyFromName } from '../utils/waterBodyFromName';
import { testSeamsEnabled } from '../deployEnv';

// The bundled demo route, selected when nothing else resolves.
import { DEMO_ROUTE_ID } from '../../data/demoRouteCoordinates';
import { loadDemoLandscapeRecord } from '../adapters/demoRouteBundle';

type DifficultyFilter = 'all' | 'easy' | 'moderate' | 'hard';

/** Provenance of a route's geometry, for the badge (ported from App.tsx). */
export function routeGeometrySource(
  route: WaterRoute,
  hasAttachedTrack: (courseId: string) => boolean = (id) => trackAttachmentStore.getCoordinates(id) !== null,
): WaterRoute['geometrySource'] {
  // #747: a rownative `track` with nothing attached is the course's own path.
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

export class RoutesStore {
  #routeService: Services['routeService'];
  #enrichment: Services['routeEnrichmentService'];
  #rownative: Services['rownativeService'] | undefined;
  #landscape: Services['landscapeService'];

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
  /** #741 FR5 — which part of a loading route's map data is being read. */
  routeEnrichmentPhase = $state<Record<string, 'water' | 'scenery'>>({});
  /** #750 FR3 — routes whose waterway is being traced in the background. */
  routeTracing = $state<Record<string, boolean>>({});
  /** #750 FR5 — courses already offered "Refresh geometry", so the offer shows once. */
  refreshOffered = $state<Set<string>>(readOffered());

  // Import panel.
  isImportOpen = $state(false);
  importRouteName = $state('');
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
    this.#rownative?.setGeometryHold?.((routeId) => this.#rowing && this.selectedRoute?.id === routeId);
    this.#rownative?.onGeometryEvent?.((event) => this.#onGeometryEvent(event));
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
   *   - A signed-in athlete gets NO auto-selection (FR11); `/` shows the
   *     "Pick a route" CTA when there is no `selectedRoute`.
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
      // the signed-in path shows the "Pick a route" CTA.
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
   * Follow sign-in. Dan, 2026-11-23: the demo route and a guest need no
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
    const loading =
      route.id === DEMO_ROUTE_ID
        ? loadDemoLandscapeRecord().then((record) => port.load(coordinates, { offline: true, record }))
        : port.load(coordinates);
    void loading.then((landscape) => {
      this.routeLandscapes = { ...this.routeLandscapes, [route.id]: landscape };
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
    return this.#signedIn;
  }

  /** An explicit choice from the catalogue; navigation to the Row screen is the caller's job. */
  selectRoute(route: WaterRoute): void {
    this.#hasPreselected = true;
    this.#select(route);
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
   *  effect, driven from the assignment rather than a reactive effect). */
  #select(route: WaterRoute | null | undefined): void {
    this.selectedRoute = route ?? null;
    if (route) this.#enrich(route);
    this.#publishSelectedRouteForTests();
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

  #enrich(route: WaterRoute): void {
    if (!this.#needsMapData(route)) return;
    this.#loadLandscape(route);
    const cached = this.#enrichment.readCached(route.id);
    if (cached.data) {
      this.routeEnrichments = { ...this.routeEnrichments, [route.id]: cached.data };
    }
    if (cached.data && !cached.stale) {
      this.routeEnrichmentLoading = { ...this.routeEnrichmentLoading, [route.id]: false };
      return;
    }
    this.routeEnrichmentLoading = { ...this.routeEnrichmentLoading, [route.id]: true };
    void this.#enrichment
      .enrichRoute(route, (phase) => {
        this.routeEnrichmentPhase = { ...this.routeEnrichmentPhase, [route.id]: phase };
      })
      .then((enrichment) => {
        this.routeEnrichments = { ...this.routeEnrichments, [route.id]: enrichment };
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
    this.routeEnrichmentLoading = { ...this.routeEnrichmentLoading, [route.id]: true };
    void this.#enrichment
      .enrichRoute(route, (phase) => {
        this.routeEnrichmentPhase = { ...this.routeEnrichmentPhase, [route.id]: phase };
      })
      .then((enrichment) => {
        this.routeEnrichments = { ...this.routeEnrichments, [route.id]: enrichment };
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
      const cached = this.#enrichment.readCached(route.id);
      if (cached.data && !cached.stale) continue;
      try {
        const enrichment = await this.#enrichment.enrichRoute(route);
        if (!alive()) return;
        this.routeEnrichments = { ...this.routeEnrichments, [route.id]: enrichment };
      } catch {
        // The selection re-tries this route if it is opened; move on.
      }
    }
  }

  /** Stop a running `prefetchEnrichments` (sign-out, teardown). */
  cancelPrefetch(): void {
    this.#prefetchGeneration += 1;
  }

  /**
   * Import a route file, dispatching on its type (App.tsx `handleRouteFileImport`,
   * issue #194 F7). Returns the imported route on success (null on failure, with
   * `importError` set); the caller selects it and navigates.
   */
  importFile(file: File): Promise<WaterRoute | null> {
    this.importError = null;
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const text = ev.target?.result as string;
        const fallbackName = this.importRouteName.trim() || file.name.replace(/\.[^.]+$/, '');
        const format = detectTrackFormat(file.name);
        try {
          if (!format) {
            throw new TrackParseError(
              `${file.name} is not a route file VirtualRow can read. Use a .gpx, .kml or .geojson file.`,
            );
          }
          let imported: WaterRoute | undefined;
          if (format === 'gpx') {
            imported = this.#routeService.importRouteFromGPX(text, {
              name: fallbackName,
              difficulty: 'moderate',
              location: 'Imported',
              tags: ['imported', 'gpx'],
            });
          } else if (format === 'kml') {
            const result = this.#routeService.importRouteFromKML(text, {
              name: this.importRouteName.trim() || undefined,
              difficulty: 'moderate',
              tags: ['imported', 'kml'],
            });
            if (result.status === 'error') throw new TrackParseError(result.error);
            if (result.status === 'selectionRequired') {
              imported = this.#routeService.finalizeKMLImport(result.candidates[0], {
                name: this.importRouteName.trim() || undefined,
                difficulty: 'moderate',
                tags: ['imported', 'kml'],
              });
            } else {
              imported = result.route;
            }
          } else {
            const parsed = JSON.parse(text) as {
              properties?: { name?: string; country?: string };
            };
            imported = this.#routeService.importRouteFromGeoJSON(text, {
              name: this.importRouteName.trim() || parsed?.properties?.name || fallbackName,
              difficulty: 'moderate',
              location: parsed?.properties?.country ?? 'Imported',
              tags: ['imported', 'geojson'],
            });
          }
          if (!imported) {
            throw new TrackParseError(`${file.name} has no route line with at least 2 points.`);
          }
          this.routeImported(imported);
          this.isImportOpen = false;
          this.importRouteName = '';
          resolve(imported);
        } catch (error) {
          this.importError =
            error instanceof Error ? error.message : `${file.name} could not be imported.`;
          resolve(null);
        }
      };
      reader.readAsText(file);
    });
  }
}
