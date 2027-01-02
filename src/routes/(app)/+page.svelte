<!--
  Row screen (#542 P1, D1-b). App.tsx's `routes` view: one route, its map, and
  the two ways to start it — connect a device and start a workout, or try a demo
  row. Finding a different route lives on the Routes screen (#219 R2).

  The main panel shows the selected route's map and details with the start
  controls; the rower's appearance and the athlete's devices live on the
  Profile screen (#777, #1627). The device sidebar went in #1627: a status chip
  under Start opens the devices pop-up, and Start opens it too unless every
  device the athlete uses is connected. Device connection, the loaded workout and the ghost choice are
  cross-view, so they come from the shared SessionStore; the conditions choice
  is persisted to localStorage. Class names, data-testids and
  copy are kept verbatim so the Row Playwright specs keep passing. Starting a
  session navigates to the workout route via the shell's session bridge.
-->
<script lang="ts">
  import { testSeamsEnabled } from '$lib/deployEnv';
  import { base } from '$app/paths';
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
  import { lastDragFactorFor } from '$lib/ui/lastDragFactor';
  import DevicesDialog from '$lib/ui/DevicesDialog.svelte';
  import DeviceStatusChip from '$lib/ui/DeviceStatusChip.svelte';
  import { sharedDevicePreferences } from '$lib/ui/devicePreferences.svelte';
  import { startDecision } from '$lib/domain/devicePreferences';
  import RouteMap from '$lib/ui/RouteMap.svelte';
  import LoadTodaysWorkoutButton from '$lib/ui/LoadTodaysWorkoutButton.svelte';
  import { heartRateProfileStore } from '$lib/adapters/heartRateProfileStore';
  import { resolveZones } from '$lib/domain/heartRateZones';
  import { decideAutoSeedAction } from '$lib/ui/demoWorkoutAutoSeed.svelte';
  import SceneryStatusBadge from '$lib/ui/SceneryStatusBadge.svelte';
  import { sceneryStatusStore } from '$lib/ui/sceneryStatusStore.svelte';
  import { readPersistedDirection } from '$lib/ui/routeDirectionStore';
  import { deviceStatus, guestStartNote, startButtonState } from '$lib/ui/startButtonState';
  import RaceInHandBanner from '$lib/ui/RaceInHandBanner.svelte';
  import { raceInHand } from '$lib/ui/raceInHand';
  import { sharedRaceStore } from '$lib/ui/sharedRaceStore';
  import { onMount } from 'svelte';
  import { getRideSession } from '$lib/ui/rideSessionContext';
  import { sharedConditionsStore } from '$lib/ui/useConditions.svelte';
  import { sharedSeasonChoiceStore, resolveSeason } from '$lib/ui/seasonChoiceStore.svelte';
  import { sharedWaterStateStore } from '$lib/ui/waterStateStore.svelte';
  import { sharedSpeedModeStore } from '$lib/ui/speedModeStore.svelte';
  import { VrEntryStore, beginStart, endVrSession } from '$lib/ui/vrEntryStore.svelte';
  import { routeSetupSummary } from '$lib/ui/routeSetupSummary';
  import { takeStartOnArrival } from '$lib/ui/startOnArrival';
  import { observeStartDock } from '$lib/ui/startDock';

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
  // "Start in VR" — only a headset-capable device sees it.
  const vrEntry = new VrEntryStore();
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
  // #1627 FR2 — Start is always pressable; a missing device opens the pop-up.
  const startButton = $derived(startButtonState({ inRace }));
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

  // Set by the press: the VR button, or the flat Start.
  let startInVr = $state(false);

  // The VR session has to be asked for inside the tap, before the gate can
  // hold the start; a start dropped while held closes it again.
  function startWorkout() {
    beginStart(startInVr, navigator.xr);
    startGate.request(
      'workout',
      routes.selectedRouteEnrichmentLoading,
      () => session.startWorkout(routes.selectedRoute, isGuestSession),
      endVrSession,
    );
  }

  function startDemo(inVr: boolean) {
    beginStart(inVr, navigator.xr);
    startGate.request(
      'demo',
      routes.selectedRouteEnrichmentLoading,
      () => session.startDemo(routes.selectedRoute, isGuestSession, demoCtaVisible),
      endVrSession,
    );
  }

  // #1627 — the athlete's devices (profile, D2) decide whether Start goes
  // straight onto the water or opens the devices pop-up first (FR2, D1-a).
  const devicePrefs = sharedDevicePreferences();
  let devicesDialog = $state<'start' | 'manage' | null>(null);

  function requestStart(inVr = false) {
    if (!routes.selectedRoute) return;
    startInVr = inVr;
    const decision = startDecision({
      prefs: devicePrefs.prefs,
      rowerConnected: session.selectedRowerConnected,
      hrConnected: session.hrConnected,
    });
    if (decision === 'start') startWorkout();
    else devicesDialog = 'start';
  }

  function startFromDialog() {
    devicesDialog = null;
    startWorkout();
  }

  // #1517 (UX-09) FR1 — "▶ Start row" in the setup dialog: press Start here,
  // through the same gates as the button (devices pop-up, map data).
  onMount(() => {
    vrEntry.probe();
    if (takeStartOnArrival() && routes.selectedRoute) requestStart();
  });

  // #1627 FR3 — the status chip, in the #1522 words.
  const rowerStatus = $derived(
    deviceStatus({ connected: session.selectedRowerConnected, simulated: session.rowerSimulated }),
  );
  const hrStatus = $derived(
    devicePrefs.prefs.usesHr ? deviceStatus({ connected: session.hrConnected, simulated: session.hrSimulated }) : null,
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

<main class="app-main">
  <!-- #1520 (UX-12) FR5 — the page's one h1. -->
  <h1 class="sr-only">Row</h1>
  <!-- #955 FR11 — signed-in athletes start with no route; the shell sends
       them to the Routes map rather than an empty "Pick a route" page
       (landingRedirect.ts). -->
  {#if routes.selectedRoute}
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
             map rather than sitting inside the right-side details panel.
             #1751 D2 (b) — on phones it is pinned to the screen's bottom. -->
        <div class="route-map-start-overlay" {@attach observeStartDock}>
          <button
            class="btn btn-start-workout"
            use:prewarmGpuOnIntent
            onclick={() => requestStart()}
          >
            {startButton.label}
          </button>
          <!-- Not in a race: its Start leads to the start line, not onto the water. -->
          {#if vrEntry.visible && !inRace}
            <button
              type="button"
              class="btn btn-start-vr"
              data-testid="start-vr"
              use:prewarmGpuOnIntent
              onclick={() => requestStart(true)}
            >
              Start in VR (alpha)
            </button>
          {/if}
          <!-- #1627 FR3 (D3) — the device sidebar's one remnant: both devices at once (#1522 FR3). -->
          <DeviceStatusChip
            rowerLabel={session.activeRowerLabel}
            {rowerStatus}
            {hrStatus}
            onOpen={() => (devicesDialog = 'manage')}
          />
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
              hrZoneUpper={resolveZones(heartRateProfileStore.get())?.upper ?? null}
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
               button has been removed. Route discovery (#219 AC2.2) is
               the Routes tab, where a signed-in rower with no route is
               sent. -->

          <!-- Offered to guests always (#219 AC7.2) and to signed-in athletes
               only via the debug-panel override (#453 FR1/FR3/FR7). -->
          {#if demoCtaVisible}
            <div class="demo-row-cta">
              <button
                class="btn btn-try-demo"
                use:prewarmGpuOnIntent
                onclick={() => startDemo(false)}
                type="button"
              >
                ▶ Try a demo row — no rowing machine needed
              </button>
              {#if vrEntry.visible}
                <button
                  type="button"
                  class="btn btn-start-vr"
                  data-testid="start-vr-demo"
                  use:prewarmGpuOnIntent
                  onclick={() => startDemo(true)}
                >
                  Try the demo in VR (alpha)
                </button>
              {/if}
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

{#if devicesDialog}
  <DevicesDialog
    prefs={devicePrefs}
    {session}
    mode={devicesDialog}
    startLabel={inRace ? '▶ Go to the start line' : startInVr ? '▶ Start in VR' : '▶ Start row'}
    gender={auth.user?.gender}
    lastDragFactor={lastDragFactorFor(auth.user?.id)}
    onClose={() => (devicesDialog = null)}
    onStart={startFromDialog}
  />
{/if}
