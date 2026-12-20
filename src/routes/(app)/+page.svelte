<!--
  Row screen (#542 P1, D1-b). App.tsx's `routes` view: one route, its map, and
  the two ways to start it — connect a device and start a workout, or try a demo
  row. Finding a different route lives on the Routes screen (#219 R2).

  The sidebar holds the device panels (rower + heart-rate); the main panel shows
  the selected route's map and details with the ghost / conditions / sound
  pickers and the start controls; the rower's appearance lives on the Profile
  screen (#777). Device connection, the loaded workout and the ghost choice are
  cross-view, so they come from the shared SessionStore; the conditions choice
  is persisted to localStorage. Class names, data-testids and
  copy are kept verbatim so the Row Playwright specs keep passing. Starting a
  session navigates to the workout route via the shell's session bridge.
-->
<script lang="ts">
  import { testSeamsEnabled } from '$lib/deployEnv';
  import { base } from '$app/paths';
  import { goto } from '$app/navigation';
  import { prewarmGpuOnIntent } from '$lib/ui/prewarmGpuOnIntent';
  import {
    externalDistanceNote,
    formatRouteDistanceKm,
    geometryProvenanceBadge,
    geometryWarningNote,
  } from '$lib/utils/geometryProvenance';
  import { getAuth } from '$lib/ui/authContext';
  import { getServices } from '$lib/ui/servicesContext';
  import { getRoutesStore } from '$lib/ui/routesContext';
  import { getSessionStore } from '$lib/ui/sessionContext';
  import { personalPaceSecPer500 } from '$lib/ui/personalPace';
  import {
    formatRouteTimeEstimate,
    routeTimeEstimate,
  } from '$lib/domain/routeTimeEstimate';
  import { getDeepLink } from '$lib/ui/deepLinkContext';
  import { enrichmentStatusCopy, routeGeometrySource } from '$lib/ui/routesStore.svelte';
  import { StartGate } from '$lib/ui/startGate.svelte';
  import { debugPreferencesStore } from '$lib/adapters/debugPreferencesStore';
  import BluetoothDevice from '$lib/ui/BluetoothDevice.svelte';
  import { lastDragFactorFor } from '$lib/ui/lastDragFactor';
  import SmartRowDevice from '$lib/ui/SmartRowDevice.svelte';
  import FTMSDevice from '$lib/ui/FTMSDevice.svelte';
  import HeartRateMonitor from '$lib/ui/HeartRateMonitor.svelte';
  import RouteMap from '$lib/ui/RouteMap.svelte';
  import LoadTodaysWorkoutButton from '$lib/ui/LoadTodaysWorkoutButton.svelte';
  import { decideAutoSeedAction } from '$lib/ui/demoWorkoutAutoSeed.svelte';
  import SceneryStatusBadge from '$lib/ui/SceneryStatusBadge.svelte';
  import { sceneryStatusStore } from '$lib/ui/sceneryStatusStore.svelte';
  import { readPersistedDirection } from '$lib/ui/routeDirectionStore';
  import { deviceStatus, guestStartNote, startButtonState, startChecklist } from '$lib/ui/startButtonState';
  import RaceInHandBanner from '$lib/ui/RaceInHandBanner.svelte';
  import { raceInHand } from '$lib/ui/raceInHand';
  import { sharedRaceStore } from '$lib/ui/sharedRaceStore';
  import { onMount } from 'svelte';
  import { getRideSession } from '$lib/ui/rideSessionContext';
  import { sharedConditionsStore } from '$lib/ui/useConditions.svelte';
  import { sharedSeasonChoiceStore, resolveSeason } from '$lib/ui/seasonChoiceStore.svelte';
  import { sharedWaterStateStore } from '$lib/ui/waterStateStore.svelte';
  import { sharedSpeedModeStore } from '$lib/ui/speedModeStore.svelte';
  import { routeSetupSummary } from '$lib/ui/routeSetupSummary';
  import { takeStartOnArrival } from '$lib/ui/startOnArrival';

  const auth = getAuth();
  const services = getServices();
  const routes = getRoutesStore();

  // #1193 FR2 — personal pace feeds the "about N min at your P:QR" badge.
  const personalPace = $derived(personalPaceSecPer500(auth.user?.id));
  function routeTimeText(distanceKm: number): string {
    return formatRouteTimeEstimate(routeTimeEstimate(distanceKm * 1000, personalPace));
  }

  // #741 VP-21 FR5 — Start and the demo row wait for the route's map data,
  // with a "start now with simple scenery" escape. A change of route drops
  // a held start.
  const startGate = new StartGate();
  // Route status: how much of the selected course's scenery is real-world.
  $effect(() => {
    void sceneryStatusStore.load();
  });

  $effect(() => {
    startGate.update(routes.selectedRouteEnrichmentLoading);
  });
  $effect(() => {
    void routes.selectedRoute?.id;
    return () => startGate.cancel();
  });
  const session = getSessionStore();
  const deepLink = getDeepLink();
  // #1510 UX-02 — a race the rower is entered in shows here, and Start takes
  // the rower to its start line.
  const race = sharedRaceStore();
  const raceId = $derived(race.race?.id ?? null);
  const inRace = $derived(
    raceInHand({
      race: race.race,
      state: race.state,
      entered: race.entered,
      myCrewDone: race.myCrewDone,
      started: race.started,
      countdownSeconds: race.countdownSeconds,
      onWater: false,
    }) !== null,
  );
  // #1509 UX-01 — heart rate is optional; only the rowing machine gates Start.
  const startButton = $derived(
    startButtonState({
      rowerConnected: session.selectedRowerConnected,
      hrConnected: session.hrConnected,
      rowerLabel: session.activeRowerLabel,
      inRace,
    }),
  );
  const ride = getRideSession();

  // #1517 (UX-09) FR2 — the choices made in the route setup dialog, in one line.
  const conditions = sharedConditionsStore();
  const seasonStore = sharedSeasonChoiceStore();
  const waterStateStore = sharedWaterStateStore();
  const speedModeStore = sharedSpeedModeStore();
  const setupLine = $derived(
    routes.selectedRoute
      ? routeSetupSummary({
          direction: readPersistedDirection(routes.selectedRoute.id) ?? 'forward',
          loop: ride.loop,
          loopLocked: ride.loopLocked,
          ghosts: ride.ghostSlots,
          conditions: conditions.conditions,
          season: resolveSeason(seasonStore.choice, routes.selectedRoute.coordinates),
          water: waterStateStore.choice,
          speedMode: speedModeStore.mode,
          sound: session.soundEnabled,
        })
      : '',
  );
  const startReady = $derived(!startButton.disabled);

  function startWorkout() {
    startGate.request('workout', routes.selectedRouteEnrichmentLoading, () =>
      session.startWorkout(routes.selectedRoute, isGuestSession),
    );
  }

  // #1517 (UX-09) FR1 — "▶ Start row" in the setup dialog: press Start here,
  // through the same gates as the button (machine, map data).
  onMount(() => {
    if (takeStartOnArrival() && startReady && routes.selectedRoute) startWorkout();
  });

  const rowerStatus = $derived(
    deviceStatus({ connected: session.selectedRowerConnected, simulated: session.rowerSimulated }),
  );
  const checklist = $derived(
    startChecklist({ rowerConnected: session.selectedRowerConnected, hrConnected: session.hrConnected }),
  );

  // #472 FR3 + FR6: a guest on the demo route gets the bundled placeholder
  // workout seeded; a sign-in while the placeholder is active clears it. The
  // decision is in a pure function so every negative case is tested without a
  // Svelte $effect harness; this effect is the thin wiring.
  let demoSeeded = $state(false);
  $effect(() => {
    const action = decideAutoSeedAction({
      activeRouteId: routes.selectedRoute?.id ?? null,
      isAuthenticated: auth.isAuthenticated,
      currentWorkout: session.currentWorkout.current,
      seeded: demoSeeded,
    });
    if (action.kind === 'seed') {
      session.currentWorkout.set(services.demoWorkoutService.getDemoWorkout());
      demoSeeded = true;
    } else if (action.kind === 'clear') {
      session.currentWorkout.set(null);
      demoSeeded = false;
    }
  });

  const testMode = testSeamsEnabled();
  // Guests are not recorded as a real workout (App.tsx line 138).
  const isGuestSession = $derived(!auth.isAuthenticated && !testMode);
  const guestNote = $derived(guestStartNote(!auth.isAuthenticated));

  // The demo CTA is for guests (#219 AC7.2) and for Playwright; signed-in
  // athletes only see it via the debug-panel override (#453 FR1/FR3).
  const showDemoCtaOverride = debugPreferencesStore.getShowDemoCtaOverride();
  const demoCtaVisible = $derived(
    !auth.isAuthenticated || !auth.user || testMode || showDemoCtaOverride,
  );
</script>

<aside class="app-sidebar">
  <div class="routes-devices-row">
    <div class="device-panel device-panel--selection">
      <div class="device-panel-heading">
        <h3 class="panel-title">Rower Device</h3>
        <!-- #1522 (UX-14) FR1/FR2 — a demo's stand-in machine reads "Simulated". -->
        <span class="device-panel-status {rowerStatus.tone}" data-testid="rower-device-status">
          {rowerStatus.label}
        </span>
      </div>
      <div class="device-selector-tabs" role="tablist" aria-label="Rower type">
        <button
          class="device-selector-tab {session.activeRowerType === 'pm5' ? 'active' : ''}"
          onclick={() => session.setActiveRowerType('pm5')}
          type="button"
        >
          PM5
        </button>
        <button
          class="device-selector-tab {session.activeRowerType === 'ftms' ? 'active' : ''}"
          onclick={() => session.setActiveRowerType('ftms')}
          type="button"
        >
          FTMS
        </button>
        <button
          class="device-selector-tab {session.activeRowerType === 'smartrow' ? 'active' : ''}"
          onclick={() => session.setActiveRowerType('smartrow')}
          type="button"
        >
          SmartRow
        </button>
      </div>
      {#if session.activeRowerType === 'pm5'}
        <BluetoothDevice gender={auth.user?.gender} lastDragFactor={lastDragFactorFor(auth.user?.id)} />
      {:else if session.activeRowerType === 'smartrow'}
        <SmartRowDevice pulleyState={session.smartRow} sessionActive={session.sessionActive} />
      {:else}
        <FTMSDevice />
      {/if}
    </div>
    <div class="device-panel">
      <HeartRateMonitor
        onConnected={() => session.setHrConnected(true)}
        onDisconnected={() => session.setHrConnected(false)}
      />
      {#if startButton.hrNote}
        <p class="device-note" data-testid="hr-optional-note">{startButton.hrNote}</p>
      {/if}
    </div>
  </div>
</aside>

<main class="app-main">
  <!-- #1520 (UX-12) FR5 — the page's one h1. -->
  <h1 class="sr-only">Row</h1>
  {#if !routes.selectedRoute}
    <!-- #955 FR11 — signed-in athletes land with no route pre-selected; the
         "Pick a route" CTA routes to `/search`. -->
    <div class="view-container view-container--routes">
      <div class="route-pick-cta" data-testid="route-pick-cta">
        <h2>Pick a route</h2>
        <p>Choose a course to start your row.</p>
        <button
          type="button"
          class="btn btn-change-route"
          onclick={() => goto(`${base}/search`)}
        >
          Browse routes
        </button>
      </div>
    </div>
  {:else}
    {@const route = routes.selectedRoute}
    {@const badge = geometryProvenanceBadge(routeGeometrySource(route))}
    {@const extNote = externalDistanceNote(route)}
    {@const scenery = sceneryStatusStore.forRoute(route)}
    <div class="view-container view-container--routes">
      <div class="map-container">
        <!-- #1476 FR2 — once reverse is chosen, the preview shows it. -->
        <RouteMap {route} direction={readPersistedDirection(route.id) ?? 'forward'} />
        <!-- #1006 item 5 — route name/location floats over the top-left of
             the map here, moved from the game screen's route summary. -->
        <div class="route-map-info-overlay" data-testid="route-map-info-overlay">
          <h2>{route.name}</h2>
          <p class="route-location">📍 {route.location}</p>
        </div>
        <!-- #1006 item 4 — Start Workout floats over the top-right of the
             map rather than sitting inside the right-side details panel. -->
        <div class="route-map-start-overlay">
          <button
            class="btn btn-start-workout"
            use:prewarmGpuOnIntent
            onclick={startWorkout}
            disabled={startButton.disabled}
          >
            {startButton.label}
          </button>
          <!-- #1522 (UX-14) FR3 — every step to a row, before the first press. -->
          <ol class="start-checklist" data-testid="start-checklist">
            {#each checklist as line (line.step)}
              <li data-done={line.done}>{line.step} {line.text}</li>
            {/each}
          </ol>
          <!-- #1574 FR5 — a guest's row is kept only as a FIT download. -->
          {#if guestNote}
            <p class="start-guest-note" data-testid="start-guest-note">{guestNote}</p>
          {/if}
        </div>
      </div>
      <div class="route-details-panel">
        {#if raceId}
          <RaceInHandBanner store={race} lobbyHref={`${base}/race?id=${encodeURIComponent(raceId)}`} />
        {/if}
        {#if deepLink.status.kind !== 'idle' && deepLink.status.kind !== 'loaded'}
          <div
            class="rownative-handoff-banner rownative-handoff-banner--{deepLink.status.kind}"
            role={deepLink.status.kind === 'error' ? 'alert' : 'status'}
          >
            {deepLink.status.kind === 'loading'
              ? `Loading rownative course ${deepLink.status.courseId}...`
              : deepLink.status.message}
            {#if deepLink.status.kind === 'error'}
              <button
                type="button"
                class="rownative-handoff-dismiss"
                onclick={() => deepLink.dismiss()}
              >
                Dismiss
              </button>
            {/if}
          </div>
        {/if}

        <div class="route-info-overlay">
          <!-- #1006 item 5 — name + location moved to the floating overlay
               on the map container. The details panel now opens with the
               meta badges. -->
          <div class="route-meta-compact">
            <span class="meta-badge">
              📏 {formatRouteDistanceKm(route.distance)}
            </span>
            {#if extNote}
              <span
                class="meta-badge meta-badge--external-distance"
                title="rownative measures a course as straight lines between its gates, so it reads short on a course that bends."
              >
                {extNote}
              </span>
            {/if}
            <span class="meta-badge">
              ⏱️ {routeTimeText(route.distance)}
            </span>
            <span class="meta-badge badge-{route.difficulty}">
              {route.difficulty}
            </span>
            {#if badge}
              <span class="meta-badge meta-badge--{badge.modifier}" title={badge.title}>
                {badge.label}
              </span>
            {/if}
          </div>
          <!-- #1517 (UX-09) FR2 — the setup, and the way back to change it. -->
          <p class="route-setup-summary" data-testid="route-setup-summary">
            <span data-testid="route-setup-line">{setupLine}</span>
            <a href="{base}/search?route={encodeURIComponent(route.id)}" data-testid="route-setup-change">Change</a>
          </p>
          {#if scenery}
            <div class="route-scenery-status">
              <SceneryStatusBadge status={scenery} detailed />
            </div>
          {/if}
          {#if geometryWarningNote(route)}
            <!-- #747 FR3: say which real line was refused, and why. -->
            <p class="route-geometry-warning" data-testid="route-geometry-warning">
              {geometryWarningNote(route)}
            </p>
          {/if}
          {#if routes.routeTracing[route.id]}
            <p class="route-enrichment-status" role="status" data-testid="route-tracing">Tracing the river…</p>
          {/if}

          {#if routes.selectedRouteEnrichmentLoading}
            <p class="route-enrichment-status" role="status">
              {enrichmentStatusCopy(routes.routeEnrichmentPhase[route.id])}
            </p>
            {#if startGate.pending}
              <p class="route-enrichment-wait">
                Your row starts as soon as the map data is in.
                <button
                  type="button"
                  class="btn btn-start-now-simple"
                  onclick={() => startGate.startNow()}
                >
                  Start now with simple scenery
                </button>
              </p>
            {/if}
          {/if}

          <!-- #821 FR6 — the ghost and loop pickers moved to /search's
               inline details pane. The pane commits the choices through the
               ride session and the shared SessionStore before the rower lands
               here, so the main screen no longer offers pre-row configuration.
          -->

          <!-- Signed-in athletes can load today's planned session from
               intervals.icu, or search a nearby day (#445). Guests get neither. -->
          {#if auth.user && services.authService.getAccessToken()}
            <LoadTodaysWorkoutButton
              authService={services.authService}
              intervalsIcuWorkoutService={services.intervalsIcuWorkoutService}
              athleteId={auth.user.id}
              onLoad={(workout) => session.currentWorkout.set(workout)}
            />
          {/if}

          {#if session.currentWorkout.current}
            <p class="loaded-workout-name" data-testid="loaded-workout-name">
              Loaded: {session.currentWorkout.current.name}
            </p>
          {/if}

          <!-- #1006 items 1 + 4 — Start Workout now floats over the map's
               top-right corner (above), and the in-panel Change route
               button has been removed. The one door to route discovery
               (#219 AC2.2) remains on the "Pick a route" CTA above. -->

          <!-- Offered to guests always (#219 AC7.2) and to signed-in athletes
               only via the debug-panel override (#453 FR1/FR3/FR7). -->
          {#if demoCtaVisible}
            <div class="demo-row-cta">
              <button
                class="btn btn-try-demo"
                use:prewarmGpuOnIntent
                onclick={() =>
                  startGate.request('demo', routes.selectedRouteEnrichmentLoading, () =>
                    session.startDemo(routes.selectedRoute, isGuestSession, demoCtaVisible),
                  )}
                type="button"
              >
                ▶ Try a demo row — no rowing machine needed
              </button>
              <p class="demo-row-note">
                Rows this route on simulated rower and heart-rate data, so you can see how it
                feels before connecting anything.
              </p>
            </div>
          {/if}

          <!-- #1006 item 3 — the Conditions and Sound pickers moved to the
               RouteConfigDialog so every per-row choice is committed at
               selection time. The Graphics picker lives in the debug
               panel (#454 Phase 1). -->
        </div>
      </div>
    </div>
  {/if}
</main>
