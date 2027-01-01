<!--
  Routes screen (#542 P1, D1-b). App.tsx's `route-search` view: the map-primary
  route browser (#505) — a MapLibre overview with the modal detail overlay,
  clustering and tile-backdrop cards, plus the drawer catalogue, filters and
  the rownative course import (#1202 removed the generic GPX/KML/GeoJSON file
  picker). The catalogue state lives in the shared
  RoutesStore; selecting or importing a route navigates to the Row screen, as
  App.tsx switched `currentView` to `routes`.

  #955 — clicking a route **title** (not the whole card) opens a modal
  `RouteConfigDialog` that gathers every play-time choice (length, direction,
  ghost rowers) and only then starts the row. The inline details pane from
  #821 has been removed; `GhostPicker` and `LoopConfigPanel` now live inside
  the dialog. The default-route feature is gone too.
-->
<script lang="ts">
  import { testSeamsEnabled } from '$lib/deployEnv';
  import { base } from '$app/paths';
  import { goto, pushState, replaceState } from '$app/navigation';
  import { page } from '$app/state';
  import { routePickTarget } from '$lib/ui/racePages';
  import { authService } from '$lib/adapters/authService';
  import { presenceOptInStore } from '$lib/adapters/presenceOptInStore';
  import { PresenceRosterService } from '$lib/adapters/presenceRosterService';
  import { RouteRosterStore } from '$lib/ui/routeRosterStore.svelte';
  import type { WaterRoute } from '$lib/types/index';
  import {
    externalDistanceNote,
    formatRouteDistanceKm,
    formatSnapshotDistance,
    geometryProvenanceBadge,
  } from '$lib/utils/geometryProvenance';
  import { loadSessions } from '$lib/adapters/localStorageWorkoutStore';
  import { personalPaceSecPer500 } from '$lib/ui/personalPace';
  import {
    formatRouteTimeEstimate,
    routeTimeEstimate,
  } from '$lib/domain/routeTimeEstimate';
  import { bestRowOnRoute } from '../../../lib/scene/ghost';
  import { getAuth } from '$lib/ui/authContext';
  import { getRoutesStore } from '$lib/ui/routesContext';
  import { canRefreshGeometry, extractRouteStatus, routeGeometrySource } from '$lib/ui/routesStore.svelte';
  import { getServices } from '$lib/ui/servicesContext';
  import { getSessionStore } from '$lib/ui/sessionContext';
  import { getRideSession } from '$lib/ui/rideSessionContext';
  import RouteOverviewMap from '$lib/ui/RouteOverviewMap.svelte';
  import { readMapHistoryView, type MapHistoryView } from '$lib/utils/mapViewHistory';
  import RouteConfigDialog from '$lib/ui/RouteConfigDialog.svelte';
  import { sharedConditionsStore } from '$lib/ui/useConditions.svelte';
  import { sharedSeasonChoiceStore, resolveSeason } from '$lib/ui/seasonChoiceStore.svelte';
  import { sharedWaterStateStore } from '$lib/ui/waterStateStore.svelte';
  import { sharedSpeedModeStore } from '$lib/ui/speedModeStore.svelte';
  import RownativeRouteImport from '$lib/ui/RownativeRouteImport.svelte';
  import BuiltCourseImport from '$lib/ui/BuiltCourseImport.svelte';
  import RouteThumbnail from '$lib/ui/RouteThumbnail.svelte';
  import RoutePresenceCount from '$lib/ui/RoutePresenceCount.svelte';
  import { PresenceCountsStore } from '$lib/ui/presenceCountsStore.svelte';
  import type { RownativeBundledCourse } from '$lib/adapters/rownativeService';
  import SceneryStatusBadge from '$lib/ui/SceneryStatusBadge.svelte';
  import { sceneryStatusStore } from '$lib/ui/sceneryStatusStore.svelte';
  import { routeOfTheWeekStore } from '$lib/ui/routeOfTheWeekStore.svelte';
  import { courseClickFor } from '$lib/ui/guestCourses';
  import type { RownativePreviewInput } from '$lib/utils/routePinClusters';
  import { routesInView, type MapView } from '$lib/utils/routesInView';
  import {
    persistDirection,
    readPersistedDirection,
    type RouteDirection,
  } from '$lib/ui/routeDirectionStore';
  import {
    clampSlotCount,
    initialGhostSetup,
    MAX_GHOST_SLOTS,
    readPersistedGhostSlots,
  } from '$lib/ui/ghostSlotsStore';
  import { requestStartOnArrival } from '$lib/ui/startOnArrival';
  import {
    areaSortedBy,
    emptyMyRoutesText,
    newFirst,
    routesListTab,
    type AreaSort,
    type RoutesListTabState,
  } from '$lib/ui/routesList';

  const auth = getAuth();
  const routes = getRoutesStore();
  const services = getServices();
  const session = getSessionStore();
  const ride = getRideSession();
  // #1006 item 3 — the conditions + sound pickers moved from the Row home
  // right-side panel into RouteConfigDialog, so the dialog commits every
  // play-time choice the row needs.
  const conditions = sharedConditionsStore();
  // #1185 FR5 — season choice, persisted. `Auto` resolves against today and
  // the open route's latitude (declared below).
  const seasonStore = sharedSeasonChoiceStore();
  // #1146 FR5 — the water state, persisted; Flat by default.
  const waterStateStore = sharedWaterStateStore();
  const speedModeStore = sharedSpeedModeStore();

  // #438 FR6 — live rower counts per route, polled every 15 s while this
  // screen is open and stopped when it leaves. The services bundle carries a
  // counts port only with a Worker URL (#1416 RR-18 FR5); otherwise no
  // request is made.
  const countsPort = services.presenceCountsService ?? null;
  const presenceCounts = countsPort ? new PresenceCountsStore({ port: countsPort }) : null;
  $effect(() => presenceCounts?.bind());

  // The route whose config dialog is open (null when the dialog is closed).
  let dialogRoute = $state<WaterRoute | null>(null);
  // #1425 (RR-27) FR1 — who is rowing the open route now, for "Start alongside".
  // Signed in with "Row with others" on; read once as the dialog opens.
  const rosterPort = new PresenceRosterService({ getAccessToken: () => authService.getAccessToken() });
  const routeRoster = new RouteRosterStore({
    port: rosterPort,
    allowed: () => auth.user !== null && presenceOptInStore.isEnabled(),
  });
  $effect(() => {
    void routeRoster.load(dialogRoute?.id ?? null);
  });
  // #1523 (UX-15) FR3 / FR4 — "Row with others" as this rower has it now.
  let presenceOn = $state(presenceOptInStore.isEnabled());
  $effect(() => presenceOptInStore.subscribe((next) => (presenceOn = next)));
  const rowingWithOthers = $derived(auth.user !== null && presenceOn);
  function turnOnPresence(): void {
    presenceOptInStore.setEnabled(true);
    void routeRoster.load(dialogRoute?.id ?? null);
  }
  // #1425 FR5 — `?route=<id>&with=<playerId>` opens that route's dialog with the rower chosen.
  let dialogWith = $state<string | null>(null);
  let linkOpened = false;
  $effect(() => {
    if (linkOpened) return;
    const routeId = page.url.searchParams.get('route');
    const withId = page.url.searchParams.get('with');
    if (!routeId) return;
    const linked = routes.listableRoutes.find((r) => r.id === routeId);
    if (!linked) return;
    linkOpened = true;
    openConfigDialog(linked);
    dialogWith = withId;
  });
  let dialogDirection = $state<RouteDirection>('forward');
  let dialogSlotCount = $state<number>(1);
  // #1185 FR5 — the season the dialog shows under `Auto`, against this route.
  const seasonResolved = $derived(
    resolveSeason(seasonStore.choice, dialogRoute?.coordinates),
  );

  // #955 FR5 — "best on this route" tracks the dialog's currently-shown route.
  const bestRowHere = $derived.by(() => {
    const user = auth.user;
    const route = dialogRoute;
    if (!user || !route) return null;
    return bestRowOnRoute(loadSessions(user.id), route.id);
  });

  // #1193 FR2 — personal pace feeds the "about N min at your P:QR" badge.
  const personalPace = $derived(personalPaceSecPer500(auth.user?.id));
  function routeTimeText(distanceKm: number): string {
    return formatRouteTimeEstimate(routeTimeEstimate(distanceKm * 1000, personalPace));
  }

  // Route status: how much of each course's scenery is real-world (#1181 bundles).
  $effect(() => {
    void sceneryStatusStore.load();
    void routeOfTheWeekStore.load();
  });

  // #822 phase 1 — rownative previews on the world map.
  let rownativePreviews = $state<readonly RownativeBundledCourse[]>([]);
  let rownativeImporting = $state<string | null>(null);

  $effect(() => {
    let cancelled = false;
    void services.rownativeService.getBundledIndex().then((list) => {
      if (!cancelled) rownativePreviews = list;
    });
    return () => {
      cancelled = true;
    };
  });

  let mapView = $state<MapView | null>(null);
  const areaList = $derived.by(() => {
    if (!mapView?.userMoved) return null;
    const inView = routesInView(routes.listableRoutes, rownativePreviews, mapView.bbox);
    const filter = routes.difficultyFilter;
    return {
      routes: filter === 'all' ? inView.routes : inView.routes.filter((r) => r.difficulty === filter),
      previews: filter === 'all' ? inView.previews : [],
    };
  });
  // #1518 (UX-10) FR4 — "My routes" and "In this area" are tabs. The first
  // zoom-in picks the area tab once; after that the rower's pick stands.
  let listTab = $state<RoutesListTabState>({ tab: 'mine', autoPicked: false });
  $effect(() => {
    const next = routesListTab(listTab, { areaAvailable: areaList !== null });
    if (next.tab !== listTab.tab || next.autoPicked !== listTab.autoPicked) listTab = next;
  });
  // FR5 — the area list sorts by name or by length.
  let areaSort = $state<AreaSort>('name');
  // FR6 — courses imported on this visit: first in "My routes", marked New.
  let freshIds = $state<ReadonlySet<string>>(new Set());
  const markFresh = (id: string) => (freshIds = new Set([...freshIds, id]));
  const showingArea = $derived(listTab.tab === 'area' && areaList !== null);
  const areaCount = $derived(areaList ? areaList.routes.length + areaList.previews.length : 0);
  const listedRoutes = $derived(
    showingArea && areaList
      ? areaSortedBy(areaList.routes, areaSort, (r) => r.name, (r) => r.distance * 1000)
      : newFirst(routes.filteredRoutes, freshIds),
  );
  const areaPreviews = $derived(
    showingArea && areaList ? areaSortedBy(areaList.previews, areaSort, (p) => p.name, (p) => p.distanceMeters) : [],
  );
  /** FR1 — the whole saved-route card opens the setup dialog; its own buttons do not. */
  function onCardKey(e: KeyboardEvent, route: WaterRoute) {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    openConfigDialog(route);
  }

  const showAuthFeatures = $derived(
    auth.isAuthenticated || testSeamsEnabled(),
  );

  const DIFFICULTIES = ['all', 'easy', 'moderate', 'hard'] as const;

  // #1521 (UX-13) FR2 — opened from a race form to pick its course: choosing a
  // route returns there with it, and the row setup dialog never opens.
  const pickTarget = $derived(routePickTarget(page.url.searchParams.get('pick'), base));

  // Back/forward through map zooms: each zoom is a shallow history entry on
  // this page, so Back returns to the previous view instead of leaving it.
  function recordMapView(view: MapHistoryView, action: 'push' | 'replace') {
    const state: App.PageState = { ...page.state, routeMapView: view };
    if (action === 'push') pushState('', state);
    else replaceState('', state);
  }

  /** Open the dialog for a route (title click, Enter/Space on title, map pin). */
  function openConfigDialog(route: WaterRoute) {
    if (pickTarget) {
      routes.selectRoute(route);
      void goto(pickTarget);
      return;
    }
    dialogRoute = route;
    dialogDirection = readPersistedDirection(route.id) ?? 'forward';
    // #1517 (UX-09) FR3 — a first visit opens with ghosts off ("Row alone").
    const ghosts = initialGhostSetup(readPersistedGhostSlots()?.slots ?? null, bestRowHere !== null);
    dialogSlotCount = ghosts.count;
    session.ghostChoice = ghosts.choice;
  }

  function closeDialog() {
    dialogRoute = null;
    dialogWith = null;
  }

  function commitAndStart(route: WaterRoute, start: boolean) {
    routes.selectRoute(route);
    // #1517 (UX-09) FR1 — "▶ Start row": the Row screen starts it as it opens.
    if (start) requestStartOnArrival();
    dialogRoute = null;
    dialogWith = null;
    void goto(`${base}/`);
  }

  function onDialogDirectionChange(d: RouteDirection) {
    dialogDirection = d;
    if (dialogRoute) persistDirection(dialogRoute.id, d);
  }

  function onDialogSlotCountChange(n: number) {
    dialogSlotCount = clampSlotCount(n);
  }

  function importRoute(route: WaterRoute) {
    markFresh(route.id);
    routes.routeImported(route);
    void goto(pickTarget ?? `${base}/`);
  }

  /** #1574 D1-a / D2-a — a guest rows any pre-baked course from this map. */
  const clickFor = (courseId: string) =>
    courseClickFor({ signedIn: showAuthFeatures, preBaked: sceneryStatusStore.isPreBaked(courseId) });

  async function rownativeImport(preview: RownativePreviewInput) {
    const click = clickFor(preview.id);
    if (click === 'sign-in') {
      routes.routesDrawerOpen = true;
      return;
    }
    if (rownativeImporting) return;
    rownativeImporting = preview.id;
    try {
      const route =
        click === 'import-bundle-only'
          ? await services.rownativeService.importCourseById(preview.id, { bundleOnly: true })
          : await services.rownativeService.importCourseById(preview.id);
      routes.routeImported(route);
      markFresh(route.id);
      openConfigDialog(route);
    } catch (err) {
      routes.importError = err instanceof Error ? err.message : 'Import failed.';
    } finally {
      rownativeImporting = null;
    }
  }

</script>

<aside class="app-sidebar"></aside>
<main class="app-main">
  <!-- #1520 (UX-12) FR5 — the page's one h1; FR3 — a top-level tab, so no back link. -->
  <h1 class="sr-only">Routes</h1>
  <div class="view-container view-container--search">
    <div
      class="route-search-screen route-search-screen--map-primary"
      data-drawer-open={routes.routesDrawerOpen}
    >
      <div class="route-search-header">
        <h2>Routes</h2>
        <button
          type="button"
          class="btn-routes-drawer-toggle"
          data-testid="routes-drawer-toggle"
          aria-expanded={routes.routesDrawerOpen}
          aria-controls="route-search-drawer"
          onclick={() => (routes.routesDrawerOpen = !routes.routesDrawerOpen)}
        >
          {routes.routesDrawerOpen ? 'Hide list' : 'Show list'}
        </button>
      </div>

      <section
        class="route-search-section route-overview-section"
        data-testid="route-overview-section"
      >
        <div class="route-overview-section__map">
          <RouteOverviewMap
            routes={routes.listableRoutes}
            selectedRouteId={routes.selectedRoute?.id ?? null}
            dimmedRouteIds={routes.dimmedRouteIds}
            onSelect={(route: WaterRoute) => openConfigDialog(route)}
            rownativePreviews={rownativePreviews}
            onRownativeSelect={rownativeImport}
            onViewChange={(view) => (mapView = view)}
            historyView={readMapHistoryView(page.state)}
            onHistoryStep={recordMapView}
            offlineBasemap={!showAuthFeatures}
          />
        </div>
      </section>

      <RouteConfigDialog
        route={dialogRoute}
        {ride}
        ghostChoice={session.ghostChoice}
        onGhostChange={(choice) => (session.ghostChoice = choice)}
        hasBest={bestRowHere !== null}
        bestPace={bestRowHere?.averagePace ?? null}
        direction={dialogDirection}
        onDirectionChange={onDialogDirectionChange}
        slotCount={dialogSlotCount}
        onSlotCountChange={onDialogSlotCountChange}
        conditionsChoice={conditions.choice}
        conditionsResolved={conditions.conditions}
        onConditionsChange={(choice) => conditions.setChoice(choice)}
        seasonChoice={seasonStore.choice}
        seasonResolved={seasonResolved}
        onSeasonChange={(choice) => seasonStore.setChoice(choice)}
        waterStateChoice={waterStateStore.choice}
        onWaterStateChange={(choice) => waterStateStore.setChoice(choice)}
        speedMode={speedModeStore.mode}
        classFactor={speedModeStore.classFactor}
        onSpeedModeChange={(mode) => speedModeStore.setMode(mode)}
        onClassFactorChange={(factor) => speedModeStore.setClassFactor(factor)}
        soundEnabled={session.soundEnabled}
        soundVolume={session.soundVolume}
        onSoundToggle={(enabled) => session.setSoundEnabled(enabled)}
        onSoundVolume={(volume) => session.setSoundVolume(volume)}
        showBackdrop={showAuthFeatures}
        personalPaceSPer500={personalPace}
        liveRowers={routeRoster.rows}
        alongsideWith={dialogWith}
        presenceOff={rowingWithOthers
          ? null
          : { signedIn: auth.user !== null, onTurnOn: turnOnPresence, onSignIn: () => void auth.login() }}
        machineConnected={session.selectedRowerConnected}
        onCommit={commitAndStart}
        onClose={closeDialog}
      />

      <div class="route-search-drawer" id="route-search-drawer">
        <section class="route-search-section">
          <h3>Add a rownative course</h3>
          {#if showAuthFeatures}
            <p class="route-search-hint">
              Paste a course ID or a rownative.icu link to add it straight away, or search the
              catalogue by name.
            </p>
            <RownativeRouteImport onRouteImported={importRoute} />
            <BuiltCourseImport onRouteImported={importRoute} />
          {:else}
            <p class="route-search-hint">
              Sign in with intervals.icu to import courses from rownative.icu.
            </p>
          {/if}
        </section>

        <section class="route-search-section routes-list">
          <div class="routes-list-header">
            <h3 data-testid="routes-list-title">
              {showingArea ? `Routes in this area (${areaCount})` : 'My routes'}
            </h3>
            <!-- #1518 (UX-10) FR4 — two tabs in the filter-button style. -->
            <div class="filter-group" role="tablist" aria-label="Route list">
              <button
                type="button"
                role="tab"
                aria-selected={!showingArea}
                class="filter-btn{showingArea ? '' : ' filter-btn--active'}"
                data-testid="routes-tab-mine"
                onclick={() => (listTab = { ...listTab, tab: 'mine' })}
              >
                My routes ({routes.filteredRoutes.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={showingArea}
                class="filter-btn{showingArea ? ' filter-btn--active' : ''}"
                data-testid="routes-tab-area"
                disabled={areaList === null}
                title={areaList === null ? 'Zoom in on the map to list the routes there' : undefined}
                onclick={() => (listTab = { tab: 'area', autoPicked: true })}
              >
                In this area ({areaCount})
              </button>
            </div>
            {#if showingArea}
              <!-- FR5 -->
              <div class="filter-group" role="group" aria-label="Sort by">
                <button
                  type="button"
                  class="filter-btn{areaSort === 'name' ? ' filter-btn--active' : ''}"
                  aria-pressed={areaSort === 'name'}
                  data-testid="routes-sort-name"
                  onclick={() => (areaSort = 'name')}
                >
                  Name
                </button>
                <button
                  type="button"
                  class="filter-btn{areaSort === 'length' ? ' filter-btn--active' : ''}"
                  aria-pressed={areaSort === 'length'}
                  data-testid="routes-sort-length"
                  onclick={() => (areaSort = 'length')}
                >
                  Length
                </button>
              </div>
            {/if}
            <div class="route-filters">
              <div class="filter-group">
                {#each DIFFICULTIES as d (d)}
                  <button
                    type="button"
                    class="filter-btn{routes.difficultyFilter === d ? ' filter-btn--active' : ''}"
                    onclick={() => (routes.difficultyFilter = d)}
                  >
                    {d === 'all' ? 'All' : d.charAt(0).toUpperCase() + d.slice(1)}
                  </button>
                {/each}
              </div>
            </div>
          </div>
          {#each listedRoutes as route (route.id)}
            {@const rownativeStatus = extractRouteStatus(route.tags)}
            {@const badge = geometryProvenanceBadge(routeGeometrySource(route))}
            {@const extNote = externalDistanceNote(route)}
            {@const scenery = sceneryStatusStore.forRoute(route)}
            <!-- #1518 (UX-10) FR1 — the whole card opens the setup dialog. -->
            <div
              class="route-item {routes.selectedRoute?.id === route.id ? 'active' : ''}"
              data-testid="route-item"
              role="button"
              tabindex="0"
              aria-label="Set up {route.name}"
              onclick={() => openConfigDialog(route)}
              onkeydown={(e) => onCardKey(e, route)}
            >
              <div class="route-item-header">
                <h4 class="route-item-title" data-testid="route-item-title" data-route-id={route.id}>{route.name}</h4>
                <div class="route-item-badges">
                  {#if freshIds.has(route.id)}
                    <span class="badge badge-source" data-testid="route-item-new">New</span>
                  {/if}
                  <span class="badge badge-{route.difficulty}">{route.difficulty}</span>
                  {#if route.source === 'rownative'}
                    <span class="badge badge-source">rownative.icu</span>
                  {/if}
                  {#if rownativeStatus}
                    <span class="badge badge-status badge-status--{rownativeStatus}">
                      {rownativeStatus.charAt(0).toUpperCase() + rownativeStatus.slice(1)}
                    </span>
                  {/if}
                  {#if badge}
                    <span class="badge badge-{badge.modifier}" title={badge.title}>
                      {badge.label}
                    </span>
                  {/if}
                  {#if routeOfTheWeekStore.isCurrent(route)}
                    <span class="badge badge-rotw" data-testid="route-item-rotw">Route of the week</span>
                  {/if}
                  {#if scenery}
                    <SceneryStatusBadge status={scenery} />
                  {/if}
                </div>
              </div>
              <p class="route-item-location">{route.location}</p>
              <div class="route-item-meta">
                <span>{formatRouteDistanceKm(route.distance)}</span>
                <span>•</span>
                <span>{routeTimeText(route.distance)}</span>
                {#if presenceCounts && rowingWithOthers}
                  <!-- #1523 FR4 — no "0 rowing" for someone who has not turned it on. -->
                  <span>•</span>
                  <RoutePresenceCount store={presenceCounts} routeId={route.id} />
                {/if}
                {#if extNote}
                  <span>•</span>
                  <span class="route-item-external-distance">{extNote}</span>
                {/if}
              </div>
              {#if route.coordinates && route.coordinates.length >= 2}
                <RouteThumbnail
                  coordinates={route.coordinates}
                  width={120}
                  height={60}
                  class="route-item-thumbnail"
                  showBackdrop={showAuthFeatures}
                />
              {/if}
              {#if routes.routeEnrichmentLoading[route.id]}
                <p class="route-item-status">Loading route data…</p>
              {/if}
              {#if routes.routeTracing[route.id]}
                <p class="route-item-status" role="status" data-testid="route-tracing">Tracing the river…</p>
              {:else if canRefreshGeometry(route)}
                <div class="route-item-refresh" data-testid="route-refresh-geometry">
                  {#if routes.showsRefreshOffer(route)}
                    <span class="route-item-status">This course can now follow the river.</span>
                  {/if}
                  <button
                    type="button"
                    class="btn-refresh-geometry"
                    onclick={(e) => (e.stopPropagation(), void routes.refreshGeometry(route))}
                  >
                    Refresh geometry
                  </button>
                  {#if routes.showsRefreshOffer(route)}
                    <button
                      type="button"
                      class="btn-refresh-geometry btn-refresh-geometry--dismiss"
                      onclick={(e) => (e.stopPropagation(), routes.dismissRefreshOffer(route))}
                    >
                      Not now
                    </button>
                  {/if}
                </div>
              {/if}
            </div>
          {/each}
          {#if !showingArea && routes.filteredRoutes.length === 0 && routes.difficultyFilter === 'all'}
            <!-- FR2 -->
            <p class="route-search-hint" data-testid="routes-mine-empty">{emptyMyRoutesText(auth.isAuthenticated)}</p>
          {/if}
          {#if showingArea && areaList}
            {#each areaPreviews as preview (preview.id)}
              {@const dist = formatSnapshotDistance(preview.distanceMeters)}
              {@const previewScenery = sceneryStatusStore.forCourse(preview.id)}
              <div
                class="route-item route-item--rownative"
                data-testid="route-item-rownative"
                data-rownative-id={preview.id}
                onclick={() => rownativeImport(preview)}
                role="button"
                tabindex="0"
                onkeydown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    void rownativeImport(preview);
                  }
                }}
              >
                <div class="route-item-header">
                  <h4>{preview.name}</h4>
                  <div class="route-item-badges">
                    <span class="badge badge-source">rownative.icu</span>
                    {#if showAuthFeatures}
                      <!-- FR3 — a click here adds the course. -->
                      <span class="badge" data-testid="route-item-add">Add</span>
                    {/if}
                    {#if routeOfTheWeekStore.isCurrent(preview.id)}
                      <span class="badge badge-rotw" data-testid="route-item-rotw">Route of the week</span>
                    {/if}
                    {#if previewScenery}
                      <SceneryStatusBadge status={previewScenery} />
                    {/if}
                  </div>
                </div>
                {#if preview.country && preview.country !== 'Unknown'}
                  <p class="route-item-location">{preview.country}</p>
                {/if}
                <div class="route-item-meta">
                  {#if dist}<span>{dist}</span>{/if}
                  {#if preview.distanceMeters > 0}
                    <span>•</span>
                    <span data-testid="route-item-time">{routeTimeText(preview.distanceMeters / 1000)}</span>
                  {/if}
                  {#if rownativeImporting === preview.id}
                    {#if dist}<span>•</span>{/if}
                    <span class="route-item-status">Importing…</span>
                  {:else if clickFor(preview.id) === 'sign-in'}
                    {#if dist}<span>•</span>{/if}
                    <span>Sign in to row this course</span>
                  {:else if !showAuthFeatures}
                    {#if dist}<span>•</span>{/if}
                    <span data-testid="route-item-guest-rowable">Row as a guest</span>
                  {/if}
                </div>
              </div>
            {/each}
            {#if areaCount === 0}
              <p class="route-search-hint" data-testid="routes-in-view-empty">
                No routes in this area. Zoom out to see more.
              </p>
            {/if}
          {/if}
        </section>

      </div>
    </div>
  </div>
</main>

<style>
  .route-item {
    /* #1518 (UX-10) FR1 — the whole card opens the setup dialog. */
    cursor: pointer;
  }
  .route-item-title {
    cursor: pointer;
    text-decoration: underline;
    text-decoration-color: transparent;
    transition: text-decoration-color 120ms ease;
  }
  .route-item:hover .route-item-title,
  .route-item:focus-visible .route-item-title {
    text-decoration-color: currentColor;
  }
</style>
