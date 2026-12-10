<!--
  Routes screen (#542 P1, D1-b). App.tsx's `route-search` view: the map-primary
  route browser (#505) — a MapLibre overview with the modal detail overlay,
  clustering and tile-backdrop cards, plus the drawer catalogue, filters, the
  rownative import and the file import. The catalogue state lives in the shared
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
  import { goto } from '$app/navigation';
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
  import { bestRowOnRoute } from '../../components/rower3d/ghost';
  import { getAuth } from '$lib/ui/authContext';
  import { getRoutesStore } from '$lib/ui/routesContext';
  import { canRefreshGeometry, extractRouteStatus, routeGeometrySource } from '$lib/ui/routesStore.svelte';
  import { getServices } from '$lib/ui/servicesContext';
  import { getSessionStore } from '$lib/ui/sessionContext';
  import { getRideSession } from '$lib/ui/rideSessionContext';
  import RouteOverviewMap from '$lib/ui/RouteOverviewMap.svelte';
  import RouteConfigDialog from '$lib/ui/RouteConfigDialog.svelte';
  import { sharedConditionsStore } from '$lib/ui/useConditions.svelte';
  import { sharedSeasonChoiceStore, resolveSeason } from '$lib/ui/seasonChoiceStore.svelte';
  import RownativeRouteImport from '$lib/ui/RownativeRouteImport.svelte';
  import RouteThumbnail from '$lib/ui/RouteThumbnail.svelte';
  import type { RownativeBundledCourse } from '$lib/adapters/rownativeService';
  import type { RownativePreviewInput } from '$lib/utils/routePinClusters';
  import { routesInView, type MapView } from '$lib/utils/routesInView';
  import {
    persistDirection,
    readPersistedDirection,
    type RouteDirection,
  } from '$lib/ui/routeDirectionStore';
  import {
    clampSlotCount,
    MAX_GHOST_SLOTS,
    readPersistedGhostSlots,
  } from '$lib/ui/ghostSlotsStore';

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

  // The route whose config dialog is open (null when the dialog is closed).
  let dialogRoute = $state<WaterRoute | null>(null);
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
  const listedRoutes = $derived(areaList ? areaList.routes : routes.filteredRoutes);

  const showAuthFeatures = $derived(
    auth.isAuthenticated || testSeamsEnabled(),
  );

  const DIFFICULTIES = ['all', 'easy', 'moderate', 'hard'] as const;

  /** Open the dialog for a route (title click, Enter/Space on title, map pin). */
  function openConfigDialog(route: WaterRoute) {
    dialogRoute = route;
    dialogDirection = readPersistedDirection(route.id) ?? 'forward';
    const persistedSlots = readPersistedGhostSlots();
    dialogSlotCount = clampSlotCount(persistedSlots?.slots.length ?? 1);
    if (persistedSlots?.slots.length && persistedSlots.slots[0]) {
      session.ghostChoice = persistedSlots.slots[0];
    }
  }

  function closeDialog() {
    dialogRoute = null;
  }

  function commitAndStart(route: WaterRoute) {
    routes.selectRoute(route);
    dialogRoute = null;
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
    routes.routeImported(route);
    void goto(`${base}/`);
  }

  async function rownativeImport(preview: RownativePreviewInput) {
    if (!showAuthFeatures) {
      routes.routesDrawerOpen = true;
      return;
    }
    if (rownativeImporting) return;
    rownativeImporting = preview.id;
    try {
      const route = await services.rownativeService.importCourseById(preview.id);
      routes.routeImported(route);
      openConfigDialog(route);
    } catch (err) {
      routes.importError = err instanceof Error ? err.message : 'Import failed.';
    } finally {
      rownativeImporting = null;
    }
  }

  async function onFileChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const imported = await routes.importFile(file);
    input.value = '';
    if (imported) void goto(`${base}/`);
  }
</script>

<svelte:head>
  <title>VirtualRow — Routes</title>
</svelte:head>

<aside class="app-sidebar"></aside>
<main class="app-main">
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
        <button type="button" class="btn-back-to-row" onclick={() => goto(`${base}/`)}>
          ← Back to Row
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
        soundEnabled={session.soundEnabled}
        soundVolume={session.soundVolume}
        onSoundToggle={(enabled) => session.setSoundEnabled(enabled)}
        onSoundVolume={(volume) => session.setSoundVolume(volume)}
        showBackdrop={showAuthFeatures}
        personalPaceSPer500={personalPace}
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
          {:else}
            <p class="route-search-hint">
              Sign in with intervals.icu to import courses from rownative.icu.
            </p>
          {/if}
        </section>

        <section class="route-search-section routes-list">
          <div class="routes-list-header">
            <h3 data-testid="routes-list-title">
              {areaList
                ? `Routes in this area (${areaList.routes.length + areaList.previews.length})`
                : 'My routes'}
            </h3>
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
            <div
              class="route-item {routes.selectedRoute?.id === route.id ? 'active' : ''}"
            >
              <div class="route-item-header">
                <h4
                  class="route-item-title"
                  data-testid="route-item-title"
                  data-route-id={route.id}
                  role="button"
                  tabindex="0"
                  onclick={() => openConfigDialog(route)}
                  onkeydown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      openConfigDialog(route);
                    }
                  }}
                >{route.name}</h4>
                <div class="route-item-badges">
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
                </div>
              </div>
              <p class="route-item-location">{route.location}</p>
              <div class="route-item-meta">
                <span>{formatRouteDistanceKm(route.distance)}</span>
                <span>•</span>
                <span>{routeTimeText(route.distance)}</span>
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
                    onclick={() => void routes.refreshGeometry(route)}
                  >
                    Refresh geometry
                  </button>
                  {#if routes.showsRefreshOffer(route)}
                    <button
                      type="button"
                      class="btn-refresh-geometry btn-refresh-geometry--dismiss"
                      onclick={() => routes.dismissRefreshOffer(route)}
                    >
                      Not now
                    </button>
                  {/if}
                </div>
              {/if}
            </div>
          {/each}
          {#if areaList}
            {#each areaList.previews as preview (preview.id)}
              {@const dist = formatSnapshotDistance(preview.distanceMeters)}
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
                  </div>
                </div>
                {#if preview.country && preview.country !== 'Unknown'}
                  <p class="route-item-location">{preview.country}</p>
                {/if}
                <div class="route-item-meta">
                  {#if dist}<span>{dist}</span>{/if}
                  {#if rownativeImporting === preview.id}
                    {#if dist}<span>•</span>{/if}
                    <span class="route-item-status">Importing…</span>
                  {:else if !showAuthFeatures}
                    {#if dist}<span>•</span>{/if}
                    <span>Sign in to row this course</span>
                  {/if}
                </div>
              </div>
            {/each}
            {#if areaList.routes.length + areaList.previews.length === 0}
              <p class="route-search-hint" data-testid="routes-in-view-empty">
                No routes in this area. Zoom out to see more.
              </p>
            {/if}
          {/if}
        </section>

        {#if showAuthFeatures}
          <section class="route-search-section route-file-import">
            <button
              type="button"
              class="btn-import-route"
              aria-expanded={routes.isImportOpen}
              aria-controls="route-file-import-body"
              onclick={() => (routes.isImportOpen = !routes.isImportOpen)}
            >
              Import a file (GPX / KML / GeoJSON)
            </button>
            {#if routes.isImportOpen}
              <div class="route-import" id="route-file-import-body">
                <label for="import-route-name">Route name</label>
                <input
                  id="import-route-name"
                  type="text"
                  class="import-name-input"
                  placeholder="Route name"
                  bind:value={routes.importRouteName}
                />
                <input
                  type="file"
                  accept=".geojson,.json,.gpx,.kml"
                  aria-label="Route file"
                  onchange={onFileChange}
                />
                {#if routes.importError}
                  <p class="import-error" role="alert">⚠ {routes.importError}</p>
                {/if}
              </div>
            {/if}
          </section>
        {/if}
      </div>
    </div>
  </div>
</main>

<style>
  .route-item {
    /* The card is inert except for the title and its own affordances (#955 D2). */
    cursor: default;
  }
  .route-item-title {
    cursor: pointer;
    text-decoration: underline;
    text-decoration-color: transparent;
    transition: text-decoration-color 120ms ease;
  }
  .route-item-title:hover,
  .route-item-title:focus-visible {
    text-decoration-color: currentColor;
    outline: none;
  }
</style>
