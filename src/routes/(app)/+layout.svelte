<!--
  The app shell (#542 P1, D1-b: SvelteKit file routes).

  Ports the pre-#542 App.tsx chrome: the `.app-container` wrapper, the brand
  header (title, nav, auth) and the `.app-layout--${view}` region. The three
  screens are file routes — `/` (Row), `/search` (Routes), `/row` (workout) —
  and the active view is derived from the path, so the nav and the layout
  modifier match what App.tsx produced from `currentView`. Class names, copy
  and structure are kept verbatim so the Playwright specs keep passing; the
  per-screen content lives in each route's +page.svelte.

  Services and auth move from the pre-#542 context to Svelte context here (F2/F3):
  one AuthStore is created and provided, and its OAuth-callback effect runs in
  onMount. The global stylesheets are imported here so every route shares them.
-->
<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { sharedPresenceOptInSync } from '$lib/ui/sharedPresence';
  import { startPartnerSession } from '$lib/ui/sharedPartners';
  import { startRowTokenRevalidation } from '$lib/ui/rowTokenRevalidation';
  import { startBuiltCourseSession } from '$lib/ui/sharedBuiltCourses';
  import { refreshRowingZones, sharedHeartRateProfileSync } from '$lib/ui/sharedHeartRate';
  import { page } from '$app/state';
  import { base } from '$app/paths';
  import { goto } from '$app/navigation';
  import { appViewFor, pageTitleFor } from '$lib/ui/appView';
  import { landingRedirect } from '$lib/ui/landingRedirect';
  import '../../index.css';
  import '../../App.css';
  import { startTelemetry } from '$lib/utils/telemetryBoot';
  import { startTelemetryShipping } from '$lib/utils/telemetryShipping';
  import { checkBootCrash, reportFromErrorBoundary } from '$lib/utils/crashBoot';
  import { crashReporterService } from '$lib/adapters/crashReporterService';
  import { getScreenWakeLockService } from '$lib/adapters/screenWakeLockService';
  import { setServices } from '$lib/ui/servicesContext';
  import { setAuth } from '$lib/ui/authContext';
  import { AuthStore } from '$lib/ui/auth.svelte';
  import { setRoutesStore } from '$lib/ui/routesContext';
  import { setSessionStore } from '$lib/ui/sessionContext';
  import { SessionStore } from '$lib/ui/sessionStore.svelte';
  import { setRideSession } from '$lib/ui/rideSessionContext';
  import { RideSessionStore } from '$lib/ui/rideSession.svelte';
  import { rehydrateRideLoop } from '$lib/ui/rideLoopHydrate';
  import { SoundSubscriptions } from '$lib/ui/soundSubscriptions.svelte';
  import { setDeepLink } from '$lib/ui/deepLinkContext';
  import { RownativeDeepLinkRunner } from '$lib/ui/deepLink.svelte';
  import AuthButton from '$lib/ui/AuthButton.svelte';
  import SessionSummary from '$lib/ui/SessionSummary.svelte';
  import {
    computeChallengeStanding,
    challengeStandingLine as formatChallengeStandingLine,
  } from '$lib/ui/challengeStanding';
  import GuestSessionSummary from '$lib/ui/GuestSessionSummary.svelte';
  import SettingsPanel from '$lib/ui/SettingsPanel.svelte';
  import CrashReportedBanner from '$lib/ui/CrashReportedBanner.svelte';
  import DebugPanel from '$lib/ui/DebugPanel.svelte';
  import { sharedRaceStore } from '$lib/ui/sharedRaceStore';
  import { startSimulatedRace, endSimulatedRace } from '$lib/entry/raceSimulator';
  import type { SimulatedRaceSettings } from '$lib/adapters/localRaceRoom';
  import { DEBUG_TOOLS, testSeamsEnabled } from '$lib/deployEnv';
  import { GraphicsQualityStore } from '$lib/ui/graphicsQuality.svelte';
  import { provideGraphicsStore } from '$lib/ui/graphicsContext';
  import { provideOpenSettings } from '$lib/ui/settingsContext';
  import { crashReportsPreferenceStore } from '$lib/adapters/crashReportsPreferenceStore';

  let { children } = $props();

  const BUILD_SHA = (import.meta.env.VITE_BUILD_SHA as string | undefined) ?? 'dev';
  const RELEASE_VERSION = BUILD_SHA === 'dev' ? 'dev' : BUILD_SHA.slice(0, 7);

  // Before any component effects run, so an error during the first mount is
  // recorded too — matches the pre-#542 main.tsx boot order.
  if (typeof window !== 'undefined') {
    startTelemetry();
    // #421: ship the log to the Worker when VITE_API_BASE_URL is baked in.
    startTelemetryShipping({ build: BUILD_SHA });
    checkBootCrash(crashReporterService, { buildSha: BUILD_SHA });
    // #473 AC2 test seam: an e2e spec forces an error-boundary trip via this
    // hook; production boundaries make the same call from their own error path.
    if (testSeamsEnabled()) {
      (window as unknown as Record<string, unknown>).__VIRTUALROW_SIMULATE_BOUNDARY__ = (
        message: string,
      ): void => {
        reportFromErrorBoundary(
          crashReporterService,
          new Error(message),
          { componentStack: '  at AlwaysThrows\n  at SceneErrorBoundary' },
          { boundary: 'Canvas3D', buildSha: BUILD_SHA },
        );
      };
    }
  }

  setServices();
  const auth = setAuth(new AuthStore());
  // The route catalogue is cross-screen state: the Routes screen selects a
  // route and the Row screen rows it, so it is provided once here.
  const routes = setRoutesStore();

  // #1414 (RR-17) — the 🐛 panel's "Simulate a race": a race on the local
  // simulator over the picked route (or the first bundled one), then the lobby.
  const raceStore = sharedRaceStore();
  /** #1514 (UX-06) FR3 — the summary's "Full results": the race's results table. */
  const openRaceResults = (id: string) => void goto(`${base}/race?id=${encodeURIComponent(id)}`);
  const simulateRace = (settings: SimulatedRaceSettings) => {
    const route = routes.selectedRoute ?? routes.routes[0];
    if (!route) return;
    void startSimulatedRace(raceStore, settings, { id: route.id, name: route.name }).then((id) => {
      if (id) openRaceResults(id);
    });
  };
  // Device connection, the loaded workout and the session lifecycle outlive
  // every view switch, so the session store is provided here too — App kept its
  // BLE subscriptions alive outside the view for the same reason.
  const session = setSessionStore(new SessionStore());
  // The live rower pipeline (the latest packet, the recording session, the start
  // sequence and the finish) also outlives the view switch, so it is provided
  // here and reads the session and route stores it was handed.
  const ride = setRideSession(new RideSessionStore(session, routes, {}, auth));

  // #955 moved the GhostPicker from the Row screen into the RouteConfigDialog,
  // which `webgpu-ride-ghost*.spec.ts` never passes through — the "Try a demo"
  // flow jumps straight to /row. Under `__PLAYWRIGHT_TESTING`, expose a
  // programmatic setter so the ghost tests can configure the pace boat
  // without re-walking the dialog.
  if (testSeamsEnabled()) {
    type GhostChoiceSeam =
      | { kind: 'none' }
      | { kind: 'best' }
      | { kind: 'pace'; paceSPer500: number; displayName?: string };
    // #1202 — routes come only from rownative.icu now, so the long-route
    // e2e specs load their synthetic courses here instead of via file upload.
    (window as unknown as Record<string, unknown>).__TEST_LOAD_ROUTE = (
      name: string,
      lngLat: readonly (readonly number[])[],
    ): string => {
      const id = routes.loadTestRoute(name, lngLat).id;
      // Like picking a course on the Routes map: the Row screen opens on it.
      // A signed-in rower with no route is sent to the map, maybe while
      // this runs, so go to the Row screen whichever page is showing.
      if (appViewFor(page.url.pathname, base) !== 'workout') void goto(`${base}/`, { replaceState: true });
      return id;
    };
    (window as unknown as Record<string, unknown>).__TEST_SET_GHOST_CHOICE = (
      choice: GhostChoiceSeam,
    ): void => {
      session.ghostChoice = choice;
    };
    // #986 — commit a full ghost-slot list (slot 0 drives the HUD + engine
    // ghost; slot 1..N drive the extra sculls via `extraGhostSources`).
    // Bypasses `clampSlotCount`, which caps at 3 to match the UI; the engine
    // then needs `__TEST_GHOST_CAP = N - 1` to render past the tier cap.
    (window as unknown as Record<string, unknown>).__TEST_SET_GHOST_SLOTS = (
      slots: readonly GhostChoiceSeam[],
      opts?: { cap?: number },
    ): void => {
      const first = slots[0] ?? { kind: 'none' as const };
      session.ghostChoice = first;
      ride.setGhostSlots(slots);
      if (typeof opts?.cap === 'number' && Number.isFinite(opts.cap)) {
        (window as unknown as { __TEST_GHOST_CAP?: number }).__TEST_GHOST_CAP = Math.max(0, Math.floor(opts.cap));
      }
    };
    // #1034 — commit a canned live-rower roster so the marketing shot
    // renderer can populate `boatPass.remoteFleet` without the WS + auth
    // stack. `rideScene` reads `window.__TEST_REMOTE_ROWERS` as a fallback
    // when `opts.remoteRowersSource` is absent, treats `distanceOffsetM` as
    // an offset from the local boat each frame, and re-stamps `tReceived`
    // from the live clock so the smoother sees the roster as fresh across
    // the shot's 8s settle (past `STALE_AFTER_MS`).
    interface RemoteRowerSeed {
      readonly playerId: string;
      readonly displayName: string;
      readonly routeId?: string;
      readonly distanceOffsetM: number;
      readonly speedMps: number;
      readonly strokeRate?: number;
    }
    (window as unknown as Record<string, unknown>).__TEST_SET_REMOTE_ROWERS = (
      rowers: readonly RemoteRowerSeed[],
    ): void => {
      (window as unknown as { __TEST_REMOTE_ROWERS?: unknown[] }).__TEST_REMOTE_ROWERS = rowers.map(
        (r) => ({ ...r, routeId: r.routeId ?? '' }),
      );
    };
  }
  // Sound subscribers (#884). The switch wires to `audioService.enable()`, but
  // the three things that actually made the row audible before #542 — the water
  // bed, the stroke splashes and the race cues — never came across in the
  // #542 cutover. One store composes all three and the owner's `$effect`
  // feeds it the live inputs.
  const sound = new SoundSubscriptions();
  const deepLink = setDeepLink(new RownativeDeepLinkRunner());

  // #1515 (UX-07) FR2 — back to the page the rower signed in from. A
  // signed-in rower with no route goes to the Routes map instead of the Row
  // screen's empty "Pick a route" page, straight after sign-in and later.
  $effect(() => {
    const next = landingRedirect({
      base,
      pathname: page.url.pathname,
      authLoading: auth.isLoading,
      signedIn: auth.user !== null,
      returnTo: auth.returnTo,
      routesLoaded: routes.routes.length > 0,
      hasSelectedRoute: routes.selectedRoute !== null,
      deepLinkPending: deepLink.status.kind === 'loading',
    });
    if (!next) return;
    if (next.clearReturn) auth.returnTo = null;
    void goto(next.to, { replaceState: true });
  });

  // The chosen route's saved starting direction, so the boat and the row
  // map set off the way the Row screen's preview shows (maintainer, 21 Dec 2026).
  $effect(() => {
    const id = routes.selectedRoute?.id;
    if (id) untrack(() => ride.adoptSavedDirection(id));
  });

  onMount(() => {
    // Complete an OAuth callback (?code=&state=) or restore a session.
    auth.init();
    routes.load();

    // #821: the loop panel used to own the localStorage read, but it now lives
    // only on /search. Rehydrate here so a rower who starts a row without ever
    // visiting /search (deep link, demo seed, test harness) still gets the
    // last loop choice.
    rehydrateRideLoop(ride);

    // Keep the device connection listeners alive for the lifetime of the app.
    const stopSession = session.init();
    // The rower-data and heart-rate subscriptions outlive the view switch too,
    // so a workout keeps recording after Routes → Row (App.tsx kept these
    // outside the view for exactly this reason).
    const stopRide = ride.init();

    // A session started programmatically (by workoutService, including from the
    // Row screen's Start/demo) opens the workout route; ending it returns to the
    // Row screen (App.tsx's window session bridge).
    // #1150: keep the mobile screen awake while an activity is running. The
    // adapter is a no-op where `navigator.wakeLock` is missing, so no gate
    // is needed here.
    const wakeLock = getScreenWakeLockService();
    const onStarted = (e: Event) => {
      session.onSessionStarted();
      // Seed the recording session now (App set it from the event detail) so the
      // workout view's `currentSession` guard is satisfied before the first packet.
      if (e instanceof CustomEvent) ride.onStarted(e.detail);
      void wakeLock?.acquire();
      void goto(`${base}/row`);
    };
    const onEnded = () => {
      session.onSessionEnded();
      void wakeLock?.release();
      // replaceState so that once the summary is dismissed, the browser back
      // button doesn't land the rower on `/row` — the workout is finished and
      // that page would start a fresh one from a cold state.
      void goto(`${base}/`, { replaceState: true });
    };
    window.addEventListener('virtualrow:sessionStarted', onStarted);
    window.addEventListener('virtualrow:sessionEnded', onEnded);

    return () => {
      stopSession();
      stopRide();
      sound.destroy();
      void wakeLock?.release();
      window.removeEventListener('virtualrow:sessionStarted', onStarted);
      window.removeEventListener('virtualrow:sessionEnded', onEnded);
    };
  });

  // Drive the ride session from the session lifecycle. App ran the activity
  // timer and the start sequence off the same `isWorkoutActive` flag and fed the
  // demo its simulator frames while the demo was on.
  $effect(() => {
    ride.setActive(session.sessionActive);
  });
  // #750 FR4: a river line found mid-row waits for the row to end.
  $effect(() => {
    routes.setRowInProgress(session.sessionActive);
  });
  $effect(() => {
    ride.setDemoListening(session.isDemoMode);
  });
  $effect(() => {
    ride.startSequence.setInputs({
      active: session.sessionActive,
      strokeAt: ride.strokeAt,
      autoStart: session.isDemoMode,
    });
  });

  // Feed the sound subscribers (#884). Every rune-tracked read goes through this
  // effect so Svelte re-runs it when the water bed, cues or stroke-splash
  // gates change. The store's own guards (idempotent water bed, one-shot cues,
  // a raf loop that starts and stops with the gate) handle re-entry — teardown
  // on unmount is wired below.
  $effect(() => {
    sound.update({
      soundEnabled: session.soundEnabled,
      sessionActive: session.sessionActive,
      cadenceSpm: ride.pm5Data?.cadence ?? 0,
      intensity: ride.strokeIntensity,
      startPhase: ride.startSequence.phase,
      countdown: ride.startSequence.countdown,
      // #1410 (RR-13) FR4 — my crew over the race line sounds the horn once, too.
      finished: ride.finish !== null || raceStore.myResult !== null,
    });
  });

  // Resolve the default route and the opening selection once routes are loaded,
  // following a later sign-in or sign-out (App.tsx's preselect effect).
  // #1416 (RR-18) FR4 — the "show me to other rowers" setting follows the
  // signed-in rower across devices.
  $effect(() => {
    if (auth.user?.id) void sharedPresenceOptInSync()?.sync();
  });
  // #417, #1707 — so are the Strava and Concept2 links and their push
  // settings: restored from D1 on every sign-in, reset on every sign-out
  // (the button, another tab, an expired session).
  onMount(() => startPartnerSession());
  // 01-01 — every upload token is checked in the background once a row starts.
  onMount(() => startRowTokenRevalidation());
  // #1713 FR9 — the sign-in check: re-queue stale scenery, pre-load ready bundles.
  onMount(() => startBuiltCourseSession());
  // #1610 — so is the heart-rate profile; the rowing zones come fresh from
  // intervals.icu on each sign-in (D1).
  $effect(() => {
    const athleteId = auth.user?.id;
    if (!athleteId) return;
    void sharedHeartRateProfileSync()?.sync().then(() => refreshRowingZones(athleteId));
  });
  $effect(() => {
    routes.syncDefaults(auth.user?.id ?? null, auth.isLoading);
  });

  // #741 VP-21 FR6 — once signed in, fetch every route's enrichment in idle
  // time, one at a time, so a route opened later starts with its real water.
  // Stops on sign-out.
  $effect(() => {
    if (!auth.user?.id || routes.routes.length === 0) return;
    void routes.prefetchEnrichments();
    return () => routes.cancelPrefetch();
  });

  // Import a `?rownativeCourseId=` deep link once auth has resolved, then select
  // the course and show the Row screen (App.tsx's deep-link effect, held until
  // auth is ready so a shared link survives a sign-in round trip).
  $effect(() => {
    deepLink.run(
      !auth.isLoading,
      (route) => {
        routes.routeImported(route);
        void goto(`${base}/`);
      },
      { guest: !auth.user },
    );
  });

  // The three screens, as App.tsx's ViewMode. Derived from the route so the
  // nav active state and the `app-layout--${view}` modifier stay in sync.
  const NAV_ITEMS = [
    { view: 'routes', label: 'Row', href: `${base}/` },
    { view: 'route-search', label: 'Routes', href: `${base}/search` },
    { view: 'challenges', label: 'Challenges', href: `${base}/challenges` },
    { view: 'progress', label: 'Progress', href: `${base}/progress` },
    // #1674 FR10 — training plans and the read-only training calendar.
    { view: 'training', label: 'Training', href: `${base}/training` },
    // #1143 — regattas and head races.
    { view: 'race', label: 'Race', href: `${base}/race` },
  ] as const;

  // #1520 (UX-12) FR2 — any path under /race lights Race (see appView.ts).
  const view = $derived(appViewFor(page.url.pathname, base));

  const isWorkoutActive = $derived(view === 'workout');

  let isNavOpen = $state(false);
  // The Settings surface (gear button → SettingsPanel), App's `settingsOpen`.
  let settingsOpen = $state(false);
  // The developer debug panel (App's `debugMode`), global behind the 🐛 toggle.
  let debugMode = $state(false);
  // The rower's graphics-quality choice (App's `useGraphicsQuality`); the engine
  // reads `graphics.performanceMode` and `graphics.distanceMode` once it
  // consumes the tiers. #591-fu P2c: two independent axes (quality + distance),
  // provided via context so /row can pull them without a prop-drill.
  const graphics = new GraphicsQualityStore();
  provideGraphicsStore(graphics);
  // #1523 (UX-15) FR7 — Preferences opens this panel.
  provideOpenSettings(() => (settingsOpen = true));
</script>

<svelte:head>
  <!-- #1520 (UX-12) FR1 — every page: "<Page> · VirtualRow". -->
  <title>{pageTitleFor(page.url.pathname, base)}</title>
</svelte:head>

<div class="app-container">
  <!-- The post-finish summary overlays whatever screen the row ended on (App
       rendered it at the app-container root). A guest gets the guest summary;
       a signed-in athlete the full one with the upload. -->
  {#if ride.guestCompletedSession}
    <GuestSessionSummary
      session={ride.guestCompletedSession}
      onRowAgain={() => ride.guestDone()}
      onExit={() => ride.guestDone()}
      onSignIn={() => void auth.login()}
      isDemo={ride.completedSessionWasDemo}
      race={ride.completedRace}
      onFullResults={(id) => {
        ride.guestDone();
        openRaceResults(id);
      }}
    />
  {/if}

  {#if ride.completedSession}
    {@const challenge = ride.challengeInProgress}
    {@const standing = challenge
      ? computeChallengeStanding({
          challengeName: challenge.challengeName,
          courseDistanceMeters: challenge.courseDistanceMeters,
          rowDistanceMeters: ride.completedSession.distance,
          rowDurationSeconds: ride.completedSession.duration,
          results: challenge.results,
        })
      : null}
    <SessionSummary
      session={ride.completedSession}
      onDone={() => ride.sessionDone()}
      onSaved={(id) => ride.sessionSaved(id)}
      isDemo={ride.completedSessionWasDemo}
      personalBest={ride.completedSessionBest}
      progress={ride.completedProgress}
      ghost={ride.completedGhost}
      routeGeometrySource={routes.selectedRoute?.geometrySource}
      challengeStandingLine={standing ? formatChallengeStandingLine(standing) : null}
      laps={ride.completedLaps}
      race={ride.completedRace}
      routeOfTheWeekCourseId={routes.selectedRoute?.source === 'rownative' ? (routes.selectedRoute.externalId ?? null) : null}
      graphicsTier={graphics.quality}
      onFullResults={(id) => {
        ride.sessionDone();
        openRaceResults(id);
      }}
    />
  {/if}

  <!-- The crash-report Settings surface and the "a report was sent" banner,
       both at the app-container root as App rendered them. -->
  <SettingsPanel
    isOpen={settingsOpen}
    onClose={() => (settingsOpen = false)}
    {crashReportsPreferenceStore}
    intervalsIcuAthleteId={auth.user?.id ?? null}
    profileName={auth.user?.name ?? null}
    {graphics}
    preferencesHref={`${base}/profile`}
  />

  <CrashReportedBanner onOpenSettings={() => (settingsOpen = true)} />

  <!-- The developer debug panel + its toggle, global on every view as App
       rendered them. Never in a production build (#1047). -->
  {#if DEBUG_TOOLS}
  <div class="debug-panel-toggle">
    <button
      type="button"
      class="btn-debug-toggle{debugMode ? ' active' : ''}"
      onclick={() => (debugMode = !debugMode)}
      title="Toggle Debug Mode"
    >
      🐛 Debug
    </button>
  </div>

  <DebugPanel
    isOpen={debugMode}
    onClose={() => (debugMode = false)}
    {graphics}
    onPm5Data={(d) => ride.onSimulatedData(d)}
    onPm5SimulatorChange={(running) => session.setPm5Simulated(running)}
    onSimulateRace={simulateRace}
    onEndRace={() => endSimulatedRace(raceStore)}
    raceSimulated={raceStore.simulated}
    pm5Data={ride.pm5Data}
    pm5Connected={session.selectedRowerConnected}
    heartRateSamples={ride.heartRateSamples}
    selectedRoute={routes.selectedRoute}
    currentView={view}
    {isWorkoutActive}
  />
  {/if}

  <header class="app-header{isWorkoutActive ? ' app-header--rowing' : ''}">
    <div class="header-content">
      <!-- #1520 FR5 — the brand is not a heading: each page has its own h1. -->
      <p class="app-title">VirtualRow</p>

      <!-- The nav stands down during a workout, as the device bar does
           (issue #219, AC8.4). -->
      {#if !isWorkoutActive}
        <button
          type="button"
          class="nav-toggle"
          aria-label="Menu"
          aria-expanded={isNavOpen}
          aria-controls="nav-overlay"
          onclick={() => (isNavOpen = !isNavOpen)}
        >
          <span></span><span></span><span></span>
        </button>
        <div class="nav-overlay" id="nav-overlay" data-open={isNavOpen}>
          <button
            type="button"
            class="nav-overlay-backdrop"
            aria-label="Close menu"
            onclick={() => (isNavOpen = false)}
          ></button>
          <nav class="app-nav" aria-label="Main">
            {#each NAV_ITEMS as item (item.view)}
              <button
                type="button"
                class="nav-tab{view === item.view ? ' active' : ''}"
                onclick={() => {
                  void goto(item.href);
                  isNavOpen = false;
                }}
              >
                {item.label}
              </button>
            {/each}
          </nav>
        </div>
      {/if}

      <div class="header-auth">
        {#if !isWorkoutActive}
          <button
            type="button"
            class="settings-gear-btn"
            aria-label="Settings"
            onclick={() => (settingsOpen = true)}
          >
            ⚙︎
          </button>
        {/if}
        <AuthButton profileHref={`${base}/profile`} showProfile={!isWorkoutActive} />
      </div>
    </div>
    {#if !auth.isAuthenticated}
      <p class="signed-out-notice{isWorkoutActive ? ' signed-out-notice--rowing' : ''}">
        You are rowing as a guest — sessions are not saved. Sign in with intervals.icu to keep
        them.
      </p>
    {/if}
  </header>

  <div class="app-layout app-layout--{view}">
    {@render children()}
  </div>

  <a
    class="release-version"
    href="/virtualrow/changelog.html"
    data-testid="release-version"
    title="View change log"
  >
    {RELEASE_VERSION}
  </a>
</div>

<style>
  .release-version {
    position: fixed;
    right: 6px;
    bottom: 4px;
    /* 11px, the floor (#195, #1251 FR4). */
    font-size: 11px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    color: rgba(255, 255, 255, 0.45);
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.5);
    user-select: none;
    z-index: 10;
    letter-spacing: 0.02em;
    text-decoration: none;
  }
  .release-version:hover,
  .release-version:focus-visible {
    color: rgba(255, 255, 255, 0.85);
  }
</style>
