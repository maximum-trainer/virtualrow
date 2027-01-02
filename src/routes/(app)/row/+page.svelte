<!--
  Workout screen (#542 P1) — App.tsx's `workout` view ported to Svelte.

  The live rowing session: the 3D stage (the engine draws into `Canvas3DHost`'s
  canvas, fed the per-frame row state through the `getFrame` seam), the route
  loading bar, the structured-workout block panel, the route summary and map
  overlay, the start/finish callouts, and the HUD. Device connection, the
  recording session, the start sequence and the finish live on the shell's
  SessionStore / RideSessionStore, provided in `+layout.svelte`, so a session
  keeps recording across the Routes → Row navigation.

  DOM, class names, data-testids and copy match App.tsx so the Playwright
  workout specs keep resolving (AC2). The session summary that opens after the
  finish lands with the next slice.
-->
<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { afterFirstPaint } from '$lib/ui/afterFirstPaint';
  import { landscapeForParkland } from '$lib/scenery/parkland';
  import { routeForFlatHorizon } from '$lib/scenery/flatHorizon';
  import { readGraphicsFeatures } from '$lib/adapters/graphicsFeatureSource';
  import { testSeamsEnabled } from '$lib/deployEnv';
  import { base } from '$app/paths';
  import { beforeNavigate, goto } from '$app/navigation';
  import { page } from '$app/state';
  import { attach } from '$lib/renderer/engine/attach';
  import { isTelemetryPublished, resolvePerformanceMode, shouldCheckGpu, shouldProbeTiers } from '../../../lib/scene/constants';
  import { AUTO_TIER_PROBE_POLICY, RENDER_BUDGET_TIER_WEIGHTS, TierProbe, probeScene } from '$lib/ui/tierProbe.svelte';
  import { forgetAutoTierOnGpuChange, writeProbedAutoTier } from '$lib/adapters/autoTierStore';
  import { pageGpuProfileHost, readGpuProfile } from '$lib/adapters/gpuProfile';
  import { adapterFingerprint, estimateStartTier } from '$lib/domain/gpuStartTier';
  import { Either } from 'effect';
  import { getGraphicsStore } from '$lib/ui/graphicsContext';
  import { prepareEngineRouteCached, toEngineRouteCached } from '$lib/ui/sceneryRoute';
  import { measureAttach } from '$lib/renderer/engine/attachMeasure';
  import { holdForTierProbe, progressFromReports, withPhaseCounts, type PhaseCount } from '$lib/utils/loadingProgress';
  import { getSessionStore } from '$lib/ui/sessionContext';
  import { getRideSession } from '$lib/ui/rideSessionContext';
  import { getRoutesStore } from '$lib/ui/routesContext';
  import { getAuth } from '$lib/ui/authContext';
  import { CrewPreferenceStore } from '$lib/ui/useCrewPreference.svelte';
  import { resolveCrew } from '../../../lib/scene/crewModel';
  import { RowerAppearanceStore } from '$lib/ui/useRowerAppearance.svelte';
  import { sharedConditionsStore } from '$lib/ui/useConditions.svelte';
  import { sharedSeasonChoiceStore, resolveSeason } from '$lib/ui/seasonChoiceStore.svelte';
  import { sharedWaterStateStore } from '$lib/ui/waterStateStore.svelte';
  import { sunDirFor } from '$lib/renderer/plan/solarPosition';
  import { observeHudInsets } from '$lib/ui/hudInsets';
  import { isCompactHud, isCondensedWorkout, rowViewOf, viewportLiftForStack, type HudInsets, type HudLayout } from '$lib/ui/rowHudPlan';
  import { hudLayoutPreferenceStore } from '$lib/adapters/hudLayoutPreferenceStore';
  import { forceCurvePanelPreferenceStore } from '$lib/adapters/forceCurvePanelPreferenceStore';
  import { spokenCuesPreferenceStore } from '$lib/adapters/spokenCuesPreferenceStore';
  import { spokenCuesService } from '$lib/adapters/spokenCuesService';
  import {
    initialSpokenCueState,
    stepSpokenCues,
    type SpokenCueState,
  } from '$lib/domain/spokenCues';
  import { spokenCompliancePrompt, spokenInterval } from '$lib/domain/spokenCueWorkout';
  import { paletteFromPreference, presenceAppearanceFromPreference, rowerSceneKey, withRaceHull } from '$lib/renderer/plan/crewPalette';
  import { createPresencePublisher, type PresenceStatus } from '$lib/adapters/presencePublisher';
  import { presenceRowState } from '$lib/domain/presenceWire';
  import { presenceMark } from '$lib/ui/presenceMark';
  import { presenceService as stubPresenceService } from '$lib/adapters/presenceService';
  import { runEither } from '$lib/entry/runEffect';
  import { getServices } from '$lib/ui/servicesContext';
  import { RemoteRowersStore } from '$lib/ui/remoteRowersStore.svelte';
  import { presenceOptInStore } from '$lib/adapters/presenceOptInStore';
  import { presenceNameStore } from '$lib/adapters/presenceNameStore';
  import { rowPresenceAuth } from '$lib/ui/rowPresenceAuth';
  import { LiveRowersView } from '$lib/ui/liveRowersView.svelte';
  import { liveRowerDots } from '$lib/ui/routeMapDraw';
  import type { RideLocalPresenceUpdate } from '$lib/ui/rideCanvas';
  import { FullscreenStore } from '$lib/ui/fullscreen.svelte';
  import { CameraViewStore } from '$lib/ui/cameraView.svelte';
  import Canvas3DHost, { type CanvasBackend } from '$lib/ui/Canvas3DHost.svelte';
  import RouteLoadingBar from '$lib/ui/RouteLoadingBar.svelte';
  import LandscapeAttribution from '$lib/ui/LandscapeAttribution.svelte';
  import WorkoutBlockPanel from '$lib/ui/WorkoutBlockPanel.svelte';
  import { paceTargetGap, targetSplitOf } from '$lib/ui/paceTargetGap';
  import { rowSoFar } from '$lib/domain/rowSoFar';
  import { resolveZones, zoneOf } from '$lib/domain/heartRateZones';
  import { heartRateProfileStore } from '$lib/adapters/heartRateProfileStore';
  import { getOpenSettings } from '$lib/ui/settingsContext';
  import { DEMO_WORKOUT_ID } from '$lib/data/demoWorkout';
  import RouteMap from '$lib/ui/RouteMap.svelte';
  import RaceHud from '$lib/ui/RaceHud.svelte';
  import { raceRowPlan } from '$lib/ui/raceRowPlan';
  import { raceRowRecord } from '$lib/ui/raceRowSummary';
  import { shouldAskBeforeLeavingRow } from '$lib/ui/rowLeaveGuard';
  import { crewReady, demoHeldForRace, startCallStage, startCallWords, type StartCallStage } from '$lib/ui/raceStartCalls';
  import { sharedRaceStore } from '$lib/ui/sharedRaceStore';
  import { raceCourseWidthM } from '$lib/ui/raceWater';
  import PlaceCaption from '$lib/ui/PlaceCaption.svelte';
  import { captionAt, namedPlacesForRoute } from '$lib/scenery/namedPlaces';
  import { directedPlaces } from '$lib/domain/directedRoute';
  import StartCallout from '$lib/ui/StartCallout.svelte';
  import FinishBanner from '$lib/ui/FinishBanner.svelte';
  import PresenceAskBanner from '$lib/ui/PresenceAskBanner.svelte';
  import { raceFinishText, startIsQuiet } from '$lib/domain/race';
  import RowHud from '$lib/ui/RowHud.svelte';
  import TierDropToast from '$lib/ui/TierDropToast.svelte';
  import WebGpuUnsupported from '$lib/ui/WebGpuUnsupported.svelte';
  import MapDataUnavailableNotice from '$lib/ui/MapDataUnavailableNotice.svelte';
  import { enrichmentSourceOf } from '$lib/adapters/routeEnrichmentService';
  import LoopConfigPanel from '$lib/ui/LoopConfigPanel.svelte';
  import { currentLap } from '$lib/ui/rideLoop';
  import { chaseBoatScreenBox } from '$lib/renderer/engine/boatScreenBox';
  import { NO_INSETS } from '$lib/renderer/math/projectionWithInsets';

  const session = getSessionStore();
  const ride = getRideSession();
  // #1608 FR1 — the pause card's Settings opens the layout's gear panel.
  const openSettings = getOpenSettings() ?? null;
  const routes = getRoutesStore();
  // #1425 (RR-27) FR5 — a "row with" link (`/row?route=<id>&with=<playerId>`)
  // opens that route's dialog with the rower chosen.
  $effect(() => {
    const linkRoute = page.url.searchParams.get('route');
    const linkWith = page.url.searchParams.get('with');
    if (!linkRoute || !linkWith) return;
    void goto(`${base}/search?route=${encodeURIComponent(linkRoute)}&with=${encodeURIComponent(linkWith)}`, { replaceState: true });
  });
  const auth = getAuth();
  const crewPreference = new CrewPreferenceStore();
  // #578 FR2 — read the stored rower appearance so the engine renders the
  // athlete's current clothing/hair/hat on the first frame, and on every rebuild.
  const rowerAppearance = new RowerAppearanceStore();
  // #578 FR5 — push every subsequent picker change through the host.
  // $derived wraps the current palette in a new object so Canvas3DHost's
  // $effect fires on each edit even when the palette object identity
  // would otherwise be reused.
  // #1409 (RR-12) FR5 — in a race my hull is my lane colour.
  const appearancePatch = $derived({
    palette: withRaceHull(paletteFromPreference(rowerAppearance.appearance), sharedRaceStore().myColour),
  });

  // #730 VP-12 — the rower's Dawn / Midday / Golden hour / Overcast / Dusk
  // choice from the home screen's picker, resolved against the clock. The
  // host passes it at attach and relights the scene when it changes.
  const conditions = sharedConditionsStore();
  // #1185 FR5 — the rower's season choice, resolved against today and the
  // route's latitude for `auto`. Passed at attach.
  const seasonStore = sharedSeasonChoiceStore();
  // #1146 FR1/FR5 — the rower's water state (Flat by default).
  const waterStateStore = sharedWaterStateStore();
  const resolvedSeason = $derived(
    resolveSeason(seasonStore.choice, routes.selectedRoute?.coordinates),
  );

  const testMode = testSeamsEnabled();
  // #893 FR3 — with conditions on `auto`, the sun stands where this row's
  // start and the route's place put it. Never under test: baselines must not
  // depend on when CI ran.
  const rowStartedAt = new Date();
  const realSun = $derived.by(() => {
    if (testMode || conditions.choice !== 'auto') return undefined;
    const at = routes.selectedRoute?.coordinates?.[0];
    return at ? sunDirFor(rowStartedAt, at.lat, at.lng) : undefined;
  });
  // #753 FR5: a spec can switch the late-route rebuild back on in test mode.
  // #1187 FR6 — and the tier probe rebuilds the scene for each candidate tier.
  const rebuildOnRouteChange =
    !testMode ||
    (typeof window !== 'undefined' && (!!window.__ROWER3D_REBUILD_ON_ROUTE_CHANGE || !!window.__VIRTUALROW_FORCE_TIER_PROBE));

  // #726 VP-08 FR1 — the engine reports each load phase as it settles (the
  // boat, the crew, the flora atlas, the scenery near the start, the first
  // frame), and the bar shows them. An engine that declined has nothing to
  // load, so the bar goes and the needs-WebGPU screen shows alone.
  let loadReports = $state(new Map<string, 'done' | 'failed'>());
  // #1221 — the start loader's "n of m models" count.
  let loadCounts = $state(new Map<string, PhaseCount>());

  // Put the stage on the whole screen (#335). The control reads its element back
  // from the browser's own fullscreenchange, so hand it the stage once mounted.
  const fullscreen = new FullscreenStore();
  let stageEl = $state<HTMLDivElement | undefined>(undefined);
  $effect(() => fullscreen.bind(stageEl ?? null));

  // #733 VP-15 — the HUD panels cover the bottom of the stage. Measure what
  // they cover (on resize, fullscreen, the workout panel showing or hiding)
  // and hand it to the engine, which frames the boat in the clear part. On a
  // short stage the HUD also compacts (FR4).
  let hudInsets = $state<HudInsets | undefined>(undefined);
  let stageHeight = $state(0);
  let stageWidth = $state(0);
  // #1251 FR3 — how far up the stage the strip and its chips reach, so the
  // workout block sits on them rather than on a CSS guess.
  let bottomStack = $state(0);
  // #1739 — the workout bar sits on the stage's bottom edge and the stack
  // stands on it, so the HUD is padded up by the bar's measured height.
  let hubHeight = $state(0);
  let hubReach = $state(0);
  let stageToViewportFoot = $state(0);
  $effect(() => {
    const el = stageEl;
    if (!el) return;
    return observeHudInsets(el, (insets, stage) => {
      hudInsets = insets;
      stageHeight = stage.height;
      stageWidth = stage.width;
      bottomStack = stage.bottomStack;
      hubHeight = stage.hub;
      hubReach = stage.hubReach;
      stageToViewportFoot = stage.stageToViewportFoot;
    });
  });
  // #1739 D1 — controls fixed to the viewport's bottom-right corner (the
  // Debug button, which lives in the app layout, outside the stage) lift
  // clear of the workout bar and the Pause / End bar, in whichever order
  // they stand (a phone with its strokes sheet at the bottom keeps the bar on
  // top, 01-01).
  $effect(() => {
    const lift = viewportLiftForStack(Math.max(bottomStack, hubReach), stageToViewportFoot);
    const root = document.documentElement;
    if (lift > 0) root.style.setProperty('--row-hud-viewport-lift', `${lift}px`);
    else root.style.removeProperty('--row-hud-viewport-lift');
    return () => root.style.removeProperty('--row-hud-viewport-lift');
  });
  // #1751 AC3 — a spec checks that no HUD panel covers the boat.
  $effect(() => {
    if (!testMode || stageWidth <= 0 || stageHeight <= 0) return;
    window.__HUD_BOAT_BOX = {
      plain: chaseBoatScreenBox(stageWidth, stageHeight, hudInsets ?? NO_INSETS, false),
      framed: chaseBoatScreenBox(stageWidth, stageHeight, hudInsets ?? NO_INSETS, true),
    };
  });
  const compactHud = $derived(isCompactHud(stageHeight, stageWidth));
  const condensedWorkout = $derived(isCondensedWorkout(stageHeight, stageWidth));

  // Camera view, cycled on V (#328). The store owns persistence; the page owns
  // the window listener so it leaves with the ride view.
  const cameraView = new CameraViewStore();
  $effect(() => cameraView.bindKeyboard());
  // #1609 FR2 — the wheel over the 3D view nudges the camera's distance.
  $effect(() => (stageEl ? cameraView.bindWheel(stageEl) : undefined));

  const workout = $derived(session.currentWorkout);

  // The engine reads a `SceneryRoute` (curvePoints + totalDistanceMeters + loop
  // flag + per-progress shore widths) to run the boat along and build the
  // water strip. Shell's `WaterRoute` carries none of this, so adapt it, and
  // pass whatever enrichment the routes store already has cached so the water
  // bends with the OSM-measured river (#570 AC2 + #549 scenery slice).
  const selectedEnrichment = $derived(
    routes.selectedRoute ? routes.routeEnrichments[routes.selectedRoute.id] ?? null : null,
  );
  // #1146 FR6 — the route's named bridges and rowing clubs (OSM), for the
  // HUD caption as the rower nears one and the route map's labels.
  const namedPlaces = $derived(
    routes.selectedRoute && selectedEnrichment
      ? namedPlacesForRoute({
          coordinates: routes.selectedRoute.coordinates ?? [],
          routeMeters: routes.selectedRoute.distance * 1000,
          crossings: selectedEnrichment.crossings,
          rowingClubs: selectedEnrichment.rowingClubs,
        })
      : [],
  );
  const placeCaption = $derived(
    // #1524 (UX-16) FR2 — not over "Attention" and the first 10 s of a race.
    routes.selectedRoute && !(raceLinked && startIsQuiet(race.phase, race.myGoAtMs, race.serverNowMs))
      ? captionAt(directedPlaces(namedPlaces, ride.direction), ride.mapProgressPercent / 100, routes.selectedRoute.distance * 1000)
      : null,
  );
  // #1181 FR4 — the row screen tells the rower when the live map pipeline
  // landed a synthetic fallback instead of the course's real water, so they
  // know the generic scenery is not what the course is supposed to look
  // like, and offers one Retry.
  const enrichmentIsFallback = $derived(
    selectedEnrichment ? enrichmentSourceOf(selectedEnrichment) === 'fallback' : false,
  );
  // #1297 — real water, but the buildings and land-use query failed.
  const enrichmentSceneryMissing = $derived(selectedEnrichment?.sceneryUnavailable === true);
  // #1181 FR4 — and the row's summary records what the scenery was built from.
  $effect(() => {
    if (session.sessionActive && ride.currentSession && selectedEnrichment) {
      ride.recordEnrichmentSource(enrichmentSourceOf(selectedEnrichment));
    }
  });
  const enrichmentIsLoading = $derived(
    routes.selectedRoute ? !!routes.routeEnrichmentLoading[routes.selectedRoute.id] : false,
  );
  // #591-fu P2c: two-axis quality. Each axis prefers the user's explicit
  // choice from the GraphicsQualityStore when they've moved either slider
  // off 'auto'; otherwise falls back to the device-probed tier
  // (`resolvePerformanceMode()`), which honours `__VIRTUALROW_PERFORMANCE_MODE`
  // and the Playwright flag. The scenery builder sees ONE tier (quality) —
  // it governs kit trees, placement budget, palette gates — and the engine
  // sees BOTH (quality + distance) so sprout window / fog look-ahead can be
  // scaled independently.
  const graphics = getGraphicsStore();
  // #1187 FR6 — with quality on auto and nothing measured on this device yet,
  // build candidate tiers behind the loading screen, time each one's warm-up
  // frames on the GPU, and keep the highest that fits (stored for 30 days).
  // #1629 FR1 — the candidates are built on one fixed scene (the bundled
  // Charles demo) and its gpuMs is held to the display's frame time (at
  // least 33.3 ms), with
  // RENDER_BUDGET's per-tier GPU cost predicting the tiers not yet built.
  const tierProbe = new TierProbe({
    start: 'medium',
    weights: RENDER_BUDGET_TIER_WEIGHTS,
    // #1629 (maintainer, 21 Dec) — 30 fps, measured at full scale; the governor may soften in the row.
    policy: AUTO_TIER_PROBE_POLICY,
    keptSceneDiffers: () => {
      const fixed = routes.probeSceneRoute();
      return fixed !== null && routes.selectedRoute != null && routes.selectedRoute.id !== fixed.id;
    },
    // #1691 FR4 / FR5 — stored with the GPU it was measured on; a phone keeps one tier below until a smooth row.
    onPick: (tier) => writeProbedAutoTier(tier, probeDevice),
    // #1629 — what the check measured, for the laptop check and the debug panel.
    publish: (snapshot) => {
      if (isTelemetryPublished()) window.__VIRTUALROW_TIER_PROBE = snapshot;
    },
  });
  // #1691 — ask the browser about the GPU first (a few ms; at most
  // GPU_PROFILE_TIMEOUT_MS), holding the loading screen and building nothing:
  // a tier stored on another GPU is forgotten (FR4), and the check starts
  // from the tier the GPU family suggests (FR2) rather than always medium.
  let probeDevice: { handheld: boolean; adapter: string | null } = { handheld: false, adapter: null };
  if (typeof window !== 'undefined' && graphics?.performanceMode == null && shouldCheckGpu()) {
    tierProbe.prime();
    void runEither(readGpuProfile(pageGpuProfileHost(window))).then((result) => {
      const profile = Either.isRight(result) ? result.right : null;
      const adapter = profile ? adapterFingerprint(profile) : null;
      probeDevice = { handheld: profile?.handheld ?? false, adapter };
      forgetAutoTierOnGpuChange(adapter);
      if (!shouldProbeTiers()) {
        tierProbe.release();
        return;
      }
      const estimate = profile ? estimateStartTier(profile) : null;
      routes.prepareProbeScene();
      tierProbe.begin(estimate?.tier, estimate ? { estimate, adapter } : { adapter });
    });
  }
  onDestroy(() => tierProbe.dispose());
  const scene = $derived.by(() => {
    const fixed = routes.probeSceneRoute();
    return probeScene({
      searching: tierProbe.searching,
      selected: routes.selectedRoute,
      fixed,
      fixedReady: fixed !== null && !!routes.routeEnrichments[fixed.id],
    });
  });
  const sceneEnrichment = $derived(scene.route ? routes.routeEnrichments[scene.route.id] ?? null : null);
  const sceneLandscapeRaw = $derived(scene.route ? routes.routeLandscapes[scene.route.id] ?? null : null);
  // The `parkland` graphics flag: off, the route is laid out without the
  // map's parks and cemeteries (landscapeForParkland).
  const sceneLandscape = $derived(
    landscapeForParkland(
      sceneLandscapeRaw,
      readGraphicsFeatures(typeof window === 'undefined' ? undefined : window, resolvedTier).flags.parkland,
    ),
  );
  const resolvedTier = $derived.by(() => {
    if (typeof window === 'undefined') return undefined;
    return graphics?.performanceMode ?? tierProbe.tier ?? resolvePerformanceMode();
  });
  const resolvedDistance = $derived.by(() => {
    if (typeof window === 'undefined') return undefined;
    return graphics?.distanceMode ?? resolvedTier;
  });
  // `ride-start-split` (#729 FR6): the click's task mounted the page and
  // laid the course out (~200 ms against 150). On the flag the scene host,
  // which reads `engineRoute` and so runs the layout, mounts only after the
  // page's first paint, in a task of its own. Off, it mounts at once.
  let sceneHostReady = $state(
    untrack(() => !readGraphicsFeatures(typeof window === 'undefined' ? undefined : window, resolvedTier).flags['ride-start-split']),
  );
  $effect(() => {
    if (sceneHostReady) return;
    let cancelMount = (): void => undefined;
    // First the layout, alone (it fills the engine-route cache), then the
    // host's mount, in the task after.
    const mount = (): void => {
      void engineRoute;
      cancelMount = afterFirstPaint(() => (sceneHostReady = true));
    };
    // `layout-steps` — the layout itself in stages, a task each.
    const cancelLayout = graphicsFlags()['layout-steps']
      ? prepareEngineRouteCached(scene.route, sceneEnrichment, resolvedTier, sceneLandscape, layoutOptions(), layoutStep(), mount)
      : afterFirstPaint(mount);
    return () => {
      cancelLayout();
      cancelMount();
    };
  });
  /** The graphics flags, as the layout reads them. */
  const graphicsFlags = () => readGraphicsFeatures(typeof window === 'undefined' ? undefined : window, resolvedTier).flags;
  const layoutOptions = () => ({
    reliefWooded: graphicsFlags()['relief-wooded'],
    reliefClearsBuildings: graphicsFlags()['relief-clears-buildings'],
    osmTerraces: graphicsFlags()['osm-terraces'],
    woodDrawnGround: graphicsFlags()['wood-drawn-ground'],
    mappedHouses: graphicsFlags()['mapped-houses'],
    bankGrass: graphicsFlags()['bank-grass'],
    shoreTreeline: graphicsFlags()['shore-treeline'],
    regionalTrees: graphicsFlags()['regional-trees'],
    bankBerm: graphicsFlags()['bank-berm'],
    townFurniture: graphicsFlags()['town-furniture'],
    townscapeRing: graphicsFlags()['ring-townscape'],
    skylineHeights: graphicsFlags()['skyline-heights'],
    landmarkKit: graphicsFlags()['landmark-kit'],
    regionalBuildings: graphicsFlags()['regional-buildings'],
    buildingVariety: graphicsFlags()['building-variety'],
    terracesNear: graphicsFlags()['terraces-near'],
    regionalRoofs: graphicsFlags()['regional-roofs'],
    orielFronts: graphicsFlags()['oriel-fronts'],
    houseCrossgables: graphicsFlags()['house-crossgables'],
    masonryCommercial: graphicsFlags()['masonry-commercial'],
    blockSetbacks: graphicsFlags()['block-setbacks'],
    blockBalconies: graphicsFlags()['block-balconies'],
    blockRibbons: graphicsFlags()['block-ribbons'],
    houseBalconies: graphicsFlags()['house-balconies'],
    shopVariants: graphicsFlags()['shop-variants'],
    commercialLofts: graphicsFlags()['commercial-lofts'],
    housePorches: graphicsFlags()['house-porches'],
    houseShops: graphicsFlags()['house-shops'],
    houseShutters: graphicsFlags()['house-shutters'],
    industrialVariants: graphicsFlags()['industrial-variants'],
    halfTimber: graphicsFlags()['half-timber'],
    tripleDeckers: graphicsFlags()['triple-deckers'],
    cornerTurrets: graphicsFlags()['corner-turrets'],
    ironBalconies: graphicsFlags()['iron-balconies'],
    roofGardens: graphicsFlags()['roof-gardens'],
    balconFilant: graphicsFlags()['balcon-filant'],
    dormerBalconies: graphicsFlags()['dormer-balconies'],
    lowBowFronts: graphicsFlags()['low-bow-fronts'],
    narrowFronts: graphicsFlags()['narrow-fronts'],
    largePerimeter: graphicsFlags()['large-perimeter'],
    smallPerimeter: graphicsFlags()['small-perimeter'],
    oneStoreyShops: graphicsFlags()['one-storey-shops'],
    blockFacades: graphicsFlags()['block-facades'],
    houseArcades: graphicsFlags()['house-arcades'],
    lowVerandas: graphicsFlags()['low-verandas'],
    masonryFronts: graphicsFlags()['masonry-fronts'],
    mansardTowers: graphicsFlags()['mansard-towers'],
    loftFronts: graphicsFlags()['loft-fronts'],
    wideAprons: graphicsFlags()['wide-aprons'],
    houseTurrets: graphicsFlags()['house-turrets'],
    steppedGables: graphicsFlags()['stepped-gables'],
    terraceTiling: graphicsFlags()['terrace-tiling'],
    loneAprons: graphicsFlags()['lone-aprons'],
    apartmentVariants: graphicsFlags()['apartment-variants'],
    bundleTagKinds: graphicsFlags()['bundle-tag-kinds'],
    tiledRoofs: graphicsFlags()['tiled-roofs'],
    rowDormers: graphicsFlags()['row-dormers'],
    repeatFar: graphicsFlags()['repeat-far'],
    terraceTurnFit: graphicsFlags()['terrace-turn-fit'],
    mansardGables: graphicsFlags()['mansard-gables'],
    perimeterReach: graphicsFlags()['perimeter-reach'],
    outbuildings: graphicsFlags()['outbuildings'],
    industrialMills: graphicsFlags()['industrial-mills'],
    corniceFronts: graphicsFlags()['cornice-fronts'],
    tilingReach: graphicsFlags()['tiling-reach'],
    eaveHeights: graphicsFlags()['eave-heights'],
    outbuildingRows: graphicsFlags()['outbuilding-rows'],
    narrowRows: graphicsFlags()['narrow-rows'],
    pastelFronts: graphicsFlags()['pastel-fronts'],
    northGermanFronts: graphicsFlags()['north-german-fronts'],
    regionalArchitecture: graphicsFlags()['regional-architecture'],
    shopWalls: graphicsFlags()['shop-walls'],
    rowUnique: graphicsFlags()['row-unique'],
    moreDormers: graphicsFlags()['more-dormers'],
    turretCorners: graphicsFlags()['turret-corners'],
    blockRisalit: graphicsFlags()['block-risalit'],
    frontsToWater: graphicsFlags()['fronts-to-water'],
    pitchedBlocks: graphicsFlags()['pitched-blocks'],
    porchShutters: graphicsFlags()['porch-shutters'],
    shopFronts: graphicsFlags()['shop-fronts'],
    blockShops: graphicsFlags()['block-shops'],
    rusticBases: graphicsFlags()['rusticated-bases'],
    fireEscapes: graphicsFlags()['fire-escapes'],
    courtyardGalleries: graphicsFlags()['courtyard-galleries'],
    blockOriels: graphicsFlags()['block-oriels'],
    houseDormers: graphicsFlags()['house-dormers'],
    storeyFit: graphicsFlags()['storey-fit'],
    rowVariety: graphicsFlags()['row-variety'],
    roofClutter: graphicsFlags()['roof-clutter'],
    townAprons: graphicsFlags()['town-aprons'],
    footprintFit: graphicsFlags()['footprint-fit'],
    treesClearBuildings: graphicsFlags()['trees-clear-buildings'],
    regionalReeds: graphicsFlags()['regional-reeds'],
    gardenBoundaries: graphicsFlags()['garden-boundaries'],
    bankFooting: graphicsFlags()['bank-footing'],
    marginVariants: graphicsFlags()['margin-variants'],
    woodlandStands: graphicsFlags()['woodland-stands'],
    bankMix: graphicsFlags()['bank-mix'],
    bankClusters: graphicsFlags()['bank-clusters'],
    // Served only from the card treeline's folder.
    treelineVariants: graphicsFlags()['treeline-variants'] && graphicsFlags()['treeline-cards'],
    townscapeVariants: graphicsFlags()['townscape-variants'],
    shoreFillEdge: graphicsFlags()['shore-fill-edge'],
    terrainHeightmap: graphicsFlags()['terrain-heightmap'],
    terrainCliffs: graphicsFlags()['terrain-cliffs'],
    terrainWays: graphicsFlags()['terrain-ways'],
    houseGrounds: graphicsFlags()['house-grounds'],
    mappedWays: graphicsFlags()['mapped-ways'],
    fieldTrails: graphicsFlags()['field-trails'],
    wayFurniture: graphicsFlags()['way-furniture'],
    regionalStreets: graphicsFlags()['regional-streets'],
    regionalLamps: graphicsFlags()['regional-lamps'],
    regionalCars: graphicsFlags()['regional-cars'],
    houseFooting: graphicsFlags()['house-footing'],
  });
  /** The first stage after the page's first paint, each later one in the next task. */
  const layoutStep = () => {
    let first = true;
    return (step: () => void): (() => void) => {
      if (first) {
        first = false;
        return afterFirstPaint(step);
      }
      const id = setTimeout(step, 0);
      return () => clearTimeout(id);
    };
  };

  // #729 FR5 — the route layout is timed as `vr:attach:route`.
  const engineRoute = $derived(
    measureAttach('route', () =>
      // The `flat-horizon` graphics flag: on land the map shows is flat, the
      // distant rows' hills become tree lines (routeForFlatHorizon).
      routeForFlatHorizon(
        toEngineRouteCached(scene.route, sceneEnrichment, resolvedTier, sceneLandscape, layoutOptions()),
        readGraphicsFeatures(typeof window === 'undefined' ? undefined : window, resolvedTier).flags['flat-horizon'],
      ),
    ),
  );

  // #542 AC11: when the engine declines (no WebGPU, software adapter, attach
  // throw) the ride view swaps the stage for the "needs WebGPU" screen; the
  // rest of the site stays reachable through the Routes link.
  let canvasBackend = $state<CanvasBackend>('stub');
  const routeLoadProgress = $derived(
    holdForTierProbe(
      withPhaseCounts(progressFromReports(loadReports, canvasBackend === 'unavailable'), loadCounts),
      tierProbe.active,
    ),
  );

  // #584 FR1 — on a device loss the engine publishes a user-facing banner on
  // `window.__ROWER3D_BANNER`. We poll it at 250 ms so a reader sees the
  // "restoring" state as soon as it lands, without the engine having to
  // reach into Svelte state. The copy itself lives in attach.ts (D2-a).
  let banner = $state<{ visible: boolean; message: string; variant: string }>({
    visible: false,
    message: '',
    variant: '',
  });
  $effect(() => {
    if (typeof window === 'undefined') return;
    const read = (): void => {
      const b = (window as unknown as {
        __ROWER3D_BANNER?: { visible: boolean; message: string; variant: string };
      }).__ROWER3D_BANNER;
      if (!b) return;
      if (
        b.visible !== banner.visible ||
        b.message !== banner.message ||
        b.variant !== banner.variant
      ) {
        banner = { visible: b.visible, message: b.message, variant: b.variant };
      }
    };
    read();
    const id = window.setInterval(read, 250);
    return () => window.clearInterval(id);
  });

  // Crewed-scull selection (#232 / #672): the stored CrewPreference wins,
  // `auto` follows the intervals.icu profile, otherwise male. The engine stays
  // free of this policy — it just loads the GLB url the shell resolves.
  const resolvedCrew = $derived(resolveCrew(auth.user?.gender ?? null, crewPreference.preference));

  const smartRow = getServices().smartRowBluetoothService;
  const smartRowCurve = $derived(
    session.smartRow.relativeCurve === ride.smartRowWarmupCurve ? null : session.smartRow.relativeCurve,
  );

  // #1083 Phase 4 — wire the local presence publisher and the live-rowers
  // roster. The publisher's lifecycle is tied to the route: it opens a
  // session when the ride starts, swaps on route change, and closes on
  // teardown. The opt-in gate (presenceOptInStore) is off by default so
  // nothing fires until the rower turns it on in Settings.
  // #1416 (RR-18) FR1/FR2 — the presence port comes from the services bundle
  // (the socket adapter with a Worker URL, else the stub), and an open
  // session's roster is bound to the scene through `RemoteRowersStore`.
  // Route change, opt-out and leaving the page close the session, which
  // releases the roster (FR6: with the setting off nothing connects).
  const presencePort = getServices().presenceService ?? stubPresenceService;
  const liveRowers = new RemoteRowersStore();
  let presenceStatus = $state<PresenceStatus>('off');
  // #1422 (RR-24) FR6 — a rower held at the start is listed, not drawn.
  const drawnLiveRowers = $derived(liveRowers.rowers.filter((r) => r.state !== 'waiting'));
  // #1420 (RR-22) — who else is on the route, sampled once a second.
  const liveRowersView = new LiveRowersView({
    rowers: () => drawnLiveRowers,
    inInterval: () => session.currentWorkout.isRunning === true,
    localHull: () => presenceAppearanceFromPreference(rowerAppearance.appearance, 'male').boat?.hull,
  });
  $effect(() => liveRowersView.start());
  const presencePublisher = $derived.by(() => {
    if (typeof window === 'undefined') return null;
    return createPresencePublisher({
      service: presencePort,
      // #438 AC7 — the token comes from the auth service, which refreshes it.
      auth: rowPresenceAuth({
        tokens: getServices().authService,
        nameChoice: () => presenceNameStore.get(),
        profileName: () => auth.user?.name,
      }),
      optInGate: () => presenceOptInStore.isEnabled(),
      minIntervalMs: 500,
      // #1422 (RR-24) FR1 — the HUD's presence mark.
      onStatus: (status) => {
        presenceStatus = status;
      },
      onSession: (session) => {
        if (session) liveRowers.bind(presencePort.remoteRowers$(session));
        else liveRowers.release();
      },
    });
  });
  const publishLocalPresence = $derived((update: RideLocalPresenceUpdate) => {
    // #1407 (RR-10) FR1 — the race room hears my stroke with each reading.
    if (racing) race.noteStroke(update);
    const routeId = routes.selectedRoute?.id;
    const p = presencePublisher;
    liveRowersView.noteLocal(update);
    if (!routeId || !p) return;
    // #1083 D5 — attach the local rower's appearance so peers render the
    // real kit and crew instead of the deterministic hash fallback.
    p.tick({
      routeId,
      ...update,
      // #1422 (RR-24) FR6 — where I am in my row.
      state: presenceRowState({
        finished: ride.finish !== null,
        paused: session.sessionState === 'paused',
        held: ride.startSequence.holdBoat,
      }),
      // #1142 FR3 / FR4 — the boat (hull, club blades) rides along.
      appearance: presenceAppearanceFromPreference(
        rowerAppearance.appearance,
        resolvedCrew === 'female' ? 'female' : 'male',
      ),
    });
  });
  $effect(() => {
    const p = presencePublisher;
    return () => {
      p?.close();
      liveRowers.release();
    };
  });
  // #1143 — a live race: its opponents ride in their drawn lanes instead of
  // the presence roster, it holds the boat until "Go" on server time, and
  // every monitor reading goes to the race room.
  const race = sharedRaceStore();
  // #1403 (RR-06) FR4 — `racing` (readings to the room, the race's start
  // call) holds only from the start to my own finish; the race stays linked
  // (boat metres, opponents, HUD) until the store leaves the room, so the
  // boat does not jump at the line.
  const racing = $derived(race.inRace);
  const raceLinked = $derived(race.live !== null && race.entered);
  // #1404 (RR-07) FR3 — the regatta's lanes fit the water over its course.
  $effect(() => {
    const r = race.race;
    const route = routes.selectedRoute;
    race.waterWidthM = r && route && route.id === r.routeId ? raceCourseWidthM(route, selectedEnrichment, r.distanceM) : null;
  });
  $effect(() => {
    ride.raceLink = raceLinked ? race : null;
    return () => {
      ride.raceLink = null;
    };
  });
  $effect(() => {
    const d = ride.pm5Data;
    if (racing && d) race.reading(ride.currentSession.distance, d.pace ?? null);
  });
  $effect(() => {
    if (!raceLinked) return;
    const timer = setInterval(() => race.tick(), 100);
    return () => clearInterval(timer);
  });
  // #1411 (RR-14) FR1 — on the water before the start: ready once the monitor
  // is on and the start area has loaded (the store sends it while unmarked).
  $effect(() => {
    // #1433 (RR-15d) FR2 — and in a one-at-a-time trial, after the start, to start my own row.
    if (!raceLinked || (race.state !== 'open' && !race.awaitingMyStart)) return;
    const ready = crewReady({
      monitorConnected: session.selectedRowerConnected,
      startAreaLoaded: loadReports.has('scenery-near'),
      rendererUnavailable: canvasBackend === 'unavailable',
    });
    if (ready && (race.mine?.ready !== true || race.awaitingMyStart)) race.ready();
  });
  // #1411 FR5 — the demo rower sits still until "Go", so it does not false-start.
  let demoHeld = false;
  $effect(() => {
    const held = session.isDemoMode && demoHeldForRace({ linked: raceLinked, done: race.myCrewDone, phase: race.phase });
    if (held === demoHeld) return;
    demoHeld = held;
    session.holdDemo(held);
  });
  // #1411 FR4 — the starter's call, spoken as well as shown.
  let startCall: StartCallStage = 'none';
  $effect(() => {
    const next = raceLinked ? startCallStage(race.started, race.phase) : 'none';
    const words = startCallWords(startCall, next);
    startCall = next;
    if (words) spokenCuesService.speak(words);
  });
  // #1403 FR4 — ending the workout leaves the race, so the next row is solo.
  let wasActive = false;
  $effect(() => {
    const active = session.sessionActive;
    if (wasActive && !active) race.leave();
    wasActive = active;
  });
  const openResults = () => {
    const id = race.race?.id;
    if (id) void goto(`${base}/race?id=${encodeURIComponent(id)}`);
  };
  // #1513 UX-05 — while I am in a race it owns the screen (see raceRowPlan).
  const racePlan = $derived(
    raceRowPlan({
      linked: raceLinked,
      entered: race.entered,
      myCrewDone: race.myCrewDone,
      state: race.state,
      phase: race.phase,
      distanceM: race.race?.distanceM ?? 0,
      boatMetres: race.boatMetres(ride.currentSession?.distance ?? 0),
      myGoAtMs: race.myGoAtMs,
      serverNowMs: race.serverNowMs,
    }),
  );
  // #1514 (UX-06) FR2 — a raced row ends through the normal end path (saved
  // and offered for upload like a free row), carrying its result to the summary.
  const raceRecord = $derived(raceLinked ? raceRowRecord(race.race, race.myResult) : null);
  const endRow = () => {
    if (raceRecord) ride.endRaceRow(raceRecord);
    else ride.endWorkout();
  };
  // #1513 FR5 — after the finish banner: end the row; the summary leads on to the results (#1514 FR3).
  let raceAfterFinish = $state(false);
  const endRowAndSeeResults = endRow;
  // #1514 FR5 — any link away from /row mid-row asks "End your row?" first.
  let leavingTo = $state<string | null>(null);
  let leaveAllowed = false;
  beforeNavigate((nav) => {
    if (leaveAllowed || nav.type === 'leave' || !nav.to) return;
    const ask = shouldAskBeforeLeavingRow({
      sessionActive: session.sessionActive,
      fromPath: page.url.pathname,
      toPath: nav.to.url.pathname,
      base,
    });
    if (!ask) return;
    nav.cancel();
    leavingTo = `${nav.to.url.pathname}${nav.to.url.search}${nav.to.url.hash}`;
  });
  const leaveRow = (end: () => void) => {
    const target = leavingTo;
    leavingTo = null;
    leaveAllowed = true;
    end();
    if (target) void goto(target);
  };
  const leaveConfirm = $derived(
    leavingTo
      ? {
          onSave: () => leaveRow(endRow),
          onDiscard: () => leaveRow(() => ride.discardWorkout()),
          onStay: () => (leavingTo = null),
        }
      : null,
  );
  const remoteRowersSource = $derived(() =>
    raceLinked ? race.opponents() : drawnLiveRowers,
  );

  // #1138 — HUD layout + target + spoken cues.
  let hudLayout = $state<HudLayout>(hudLayoutPreferenceStore.get());
  $effect(() => {
    const off = hudLayoutPreferenceStore.subscribe((next) => {
      hudLayout = next;
    });
    hudLayout = hudLayoutPreferenceStore.get();
    return off;
  });
  // #1605 — the Immersive row view (default) fills the window with the stage.
  const immersive = $derived(rowViewOf(hudLayout) === 'immersive');

  // #1137 FR2 — the force-curve panel on a phone is the rower's opt-in.
  let forceCurveOnPhones = $state(forceCurvePanelPreferenceStore.showOnPhones());
  $effect(() => forceCurvePanelPreferenceStore.subscribe((next) => (forceCurveOnPhones = next)));

  // #1610 — the heart-rate tile's training zone (intervals.icu zones, else
  // the profile's max heart rate).
  let heartRateProfile = $state(heartRateProfileStore.get());
  $effect(() => heartRateProfileStore.subscribe((next) => (heartRateProfile = next)));
  const heartRateZones = $derived(resolveZones(heartRateProfile));

  // Ride loop target in the HUD-friendly `distance | time | null` shape.
  // #1138 FR2 — a free row and a route row have no finish-line projection.
  const hudTarget = $derived.by<
    { kind: 'distance'; metres: number } | { kind: 'time'; ms: number } | null
  >(() => {
    const loop = ride.effectiveLoop;
    if (!loop) return null;
    if (loop.target.kind === 'distance' && typeof loop.target.value === 'number') {
      return { kind: 'distance', metres: loop.target.value };
    }
    if (loop.target.kind === 'time' && typeof loop.target.value === 'number') {
      return { kind: 'time', ms: loop.target.value * 1000 };
    }
    return null;
  });

  // Spoken cues controller. Silent until the rower opts in. The row screen is
  // the only place cues ever fire, so the state and the service lifecycle are
  // owned here rather than in the layout.
  let spokenCuesOn = $state(spokenCuesPreferenceStore.isEnabled());
  let spokenCueState: SpokenCueState = initialSpokenCueState();
  $effect(() => {
    spokenCuesService.setVoice(spokenCuesPreferenceStore.getVoiceUri());
    const offEnabled = spokenCuesPreferenceStore.subscribe((next) => {
      spokenCuesOn = next;
      if (!next) spokenCuesService.cancel();
    });
    const offVoice = spokenCuesPreferenceStore.subscribeVoice((next) => {
      spokenCuesService.setVoice(next);
    });
    return () => {
      offEnabled();
      offVoice();
    };
  });

  // Walk the controller on every render tick. Idempotent; it only speaks on
  // a state transition (a new 500 m marker, a new interval, the start call).
  $effect(() => {
    if (!spokenCuesOn) return;
    const phaseLabel: 'idle' | 'countdown' | 'go' | 'rowing' = (() => {
      switch (ride.startSequence.phase) {
        case 'counting':
          return 'countdown';
        case 'go':
          return 'go';
        case 'rowing':
          return 'rowing';
        default:
          return 'idle';
      }
    })();
    const split = ride.pm5Data?.pace ?? null;
    // A finished workout keeps its last progress so "Workout complete" can go out.
    const workoutProgress = workout.current ? workout.progress : null;
    const next = stepSpokenCues(spokenCueState, {
      nowMs: Date.now(),
      distanceMetres: ride.currentSession?.distance ?? 0,
      splitSecondsPer500: split,
      // #1513 FR1 — in a race the training workout's cues are silent.
      compliancePrompt: workout.isRunning && !racePlan.hideWorkout ? spokenCompliancePrompt(workoutProgress) : null,
      startPhase: phaseLabel,
      interval: racePlan.hideWorkout ? null : spokenInterval(workoutProgress, workout.segments, split),
    });
    spokenCueState = next.state;
    for (const text of next.utterances) spokenCuesService.speak(text);
  });
</script>

<main class="app-main">
  <!-- #1520 (UX-12) FR5 — the page's one h1. -->
  <h1 class="sr-only">Rowing</h1>
  <!-- #1523 (UX-15) FR5 — ask once, the first signed-in row (not the demo). -->
  <PresenceAskBanner
    store={presenceOptInStore}
    rowingSignedIn={auth.user !== null && session.sessionActive && (workout.current?.id ?? DEMO_WORKOUT_ID) !== DEMO_WORKOUT_ID}
  />
  {#if session.sessionActive && ride.currentSession}
    <div class="view-container activity-view{fullscreen.active && !fullscreen.supported ? ' activity-view--fullscreen' : ''}{immersive ? ' activity-view--immersive' : ''}">
      <div class="activity-screen">
        <div
          class="activity-route-stage{compactHud ? ' activity-route-stage--compact-hud' : ''}{condensedWorkout
            ? ' activity-route-stage--condensed-workout'
            : ''}"
          style:--row-hud-stack-height={bottomStack > 0 ? `${bottomStack}px` : undefined}
          style:--row-hud-hub-height={hubHeight > 0 ? `${hubHeight}px` : undefined}
          style:--row-hud-bottom-inset={hudInsets && hudInsets.bottom > 0 ? `${hudInsets.bottom}px` : undefined}
          bind:this={stageEl}
        >
          <!-- #542 AC11: when the engine declines (no WebGPU, software adapter,
               attach throw) we show the "needs WebGPU" screen as an overlay.
               The stage below stays mounted so specs that assert around
               `.rower3d-canvas-container` (crash-detection, crash-telemetry,
               etc.) still find it, while the overlay carries the user-facing
               message and the back link. -->
          {#if canvasBackend === 'unavailable'}
            <!-- #1514 FR5: the "WebGPU required" screen's own way out leaves without asking. -->
            <div
              class="activity-webgpu-unsupported-overlay"
              onclickcapture={(e) => {
                if (e.target instanceof Element && e.target.closest('a')) leaveAllowed = true;
              }}
            >
              <WebGpuUnsupported backHref={base + '/'} />
            </div>
          {/if}

          <!-- #584 FR1 — device-lost banner. Shows "restoring…" while the
               engine attempts a reattach on the same canvas, and
               "couldn't get it back" if the retry's device also dies.
               The rower keeps rowing underneath; the row stays recorded
               because the session is DOM-driven, not render-driven. -->
          {#if banner.visible}
            <div
              class="activity-device-lost-banner activity-device-lost-banner--{banner.variant}"
              role="status"
              aria-live="polite"
            >
              {banner.message}
            </div>
          {/if}

          <RouteLoadingBar progress={routeLoadProgress} />

          <MapDataUnavailableNotice
            isFallback={enrichmentIsFallback}
            isSceneryMissing={enrichmentSceneryMissing}
            isLoading={enrichmentIsLoading}
            hasStarted={ride.startSequence.phase === 'rowing'}
            onRetry={() => routes.selectedRoute && routes.retryEnrichment(routes.selectedRoute)}
          />

          {#if sceneHostReady && !tierProbe.awaiting}
          <Canvas3DHost
            {attach}
            tier={resolvedTier}
            distanceTier={resolvedDistance}
            route={engineRoute}
            routeId={scene.route?.id}
            {testMode}
            getFrame={() => ({ ...ride.frame(), view: cameraView.view, cameraNudge: cameraView.nudge })}
            crew={resolvedCrew}
            appearance={appearancePatch.palette}
            rebuildKey={rowerSceneKey(appearancePatch.palette)}
            {appearancePatch}
            conditions={conditions.conditions}
            season={resolvedSeason}
            waterState={waterStateStore.choice}
            sun={realSun}
            viewportInsets={hudInsets}
            reversible={ride.turnAround}
            {rebuildOnRouteChange}
            onBackend={(b) => (canvasBackend = b)}
            onLoadPhase={(phase, status) => (loadReports = new Map(loadReports).set(phase, status))}
            onLoadCount={(phase, done, total) => (loadCounts = new Map(loadCounts).set(phase, { done, total }))}
            onWarmupCost={(cost) => {
              if (scene.measure) tierProbe.report(cost);
            }}
            loadingOverlayShown={() => stageEl?.querySelector('.route-loading-bar') != null}
            {publishLocalPresence}
            {remoteRowersSource}
            raceCourse={race.course ?? undefined}
          />
          {/if}

          {#if workout.current && workout.progress && !racePlan.hideWorkout}
            <WorkoutBlockPanel
              workout={workout.current}
              segments={workout.segments}
              progress={workout.progress}
              currentPaceSecondsPer500={ride.pm5Data?.pace ?? null}
              currentRateSpm={ride.pm5Data?.cadence ?? null}
              currentHeartRate={ride.latestHeartRate}
              deviceConnected={session.selectedRowerConnected}
              isDemo={workout.current.id === DEMO_WORKOUT_ID}
            />
          {/if}

          <!-- #1006 item 5 — the top-left route name/description panel
               moved off the game screen; the name + location now float
               over the top-left of the route map on the Row home screen.
               The landscape attribution (required by the tile provider)
               stays on the ride view alongside the mini-map, and the
               demo-row badge floats centred at the top of the stage. -->
          {#if session.isDemoMode}
            <p class="activity-demo-badge" role="status">
              Demo row — simulated data, not a recorded workout
            </p>
          {/if}

          <div class="activity-map-overlay">
            <LandscapeAttribution
              landscape={routes.selectedRoute ? routes.routeLandscapes[routes.selectedRoute.id] : null}
            />
            {#if routes.selectedRoute}
              <RouteMap
                route={routes.selectedRoute}
                highlightMode={true}
                progressPercent={ride.mapProgressPercent}
                places={namedPlaces}
                others={raceLinked || presenceStatus === 'off' ? [] : liveRowerDots(liveRowersView.rows, liveRowersView.colours, routes.selectedRoute.distance * 1000, ride.direction)}
                direction={ride.direction}
              />
            {/if}
          </div>

          {#if ride.finish}
            <FinishBanner distanceMeters={ride.finish.distanceMeters} elapsedMs={ride.finish.elapsedMs} />
          {:else if race.myResult && !raceAfterFinish}
            <!-- #1410 (RR-13) FR4 — over the race line: the room's time and place. -->
            <FinishBanner distanceMeters={race.race?.distanceM ?? 0} elapsedMs={race.myResult.finishSeconds * 1000} raceResult={raceFinishText(race.myResult)} />
          {:else if !raceLinked}
            <StartCallout phase={ride.startSequence.phase} countdown={ride.startSequence.countdown} />
          {/if}
          <RaceHud store={race} onResults={openResults} onEndAndResults={endRowAndSeeResults} bind:afterFinishShown={raceAfterFinish} />
          <PlaceCaption place={placeCaption} />

          <TierDropToast />
          {#if session.activeRowerType === 'smartrow' && !session.selectedRowerConnected}
            <div class="activity-pm5-notice" role="status">
              {session.smartRow.error ?? 'SmartRow disconnected. Pull the handle to wake the pulley.'}
              <button
                type="button"
                class="btn btn-connect"
                disabled={session.smartRow.status === 'connecting'}
                onclick={() => void runEither(smartRow.connect())}
              >
                {session.smartRow.status === 'connecting' ? 'Connecting…' : 'Reconnect SmartRow'}
              </button>
            </div>
          {:else if session.pm5WorkoutNotice}
            <!-- #1315 FR3 — once, when the PM5 could not take the workout. -->
            <p class="activity-pm5-notice" role="status" data-testid="pm5-workout-notice">
              {session.pm5WorkoutNotice}
              <button type="button" class="activity-pm5-notice-close" aria-label="Dismiss" onclick={() => (session.pm5WorkoutNotice = null)}>✕</button>
            </p>
          {/if}
          <RowHud
            paceSecondsPer500={ride.pm5Data?.pace ?? null}
            strokeRate={ride.pm5Data?.cadence ?? null}
            power={ride.pm5Data?.powerStale ? null : (ride.pm5Data?.power ?? null)}
            heartRate={ride.latestHeartRate}
            hrZone={zoneOf(ride.latestHeartRate, heartRateZones)}
            distanceMeters={ride.currentSession.distance}
            elapsedMs={ride.workoutElapsedTimeMs}
            paused={session.sessionState === 'paused'}
            onPause={() => ride.pauseWorkout()}
            onResume={() => ride.resumeWorkout()}
            onReset={() => ride.resetWorkout()}
            onEnd={endRow}
            {leaveConfirm}
            race={racePlan.hud}
            controlsLocked={racePlan.controlsLocked}
            endConfirm={racePlan.endConfirm}
            {fullscreen}
            camera={cameraView}
            ghost={ride.ghostGap}
            layout={hudLayout}
            {immersive}
            paceGap={workout.current && !racePlan.hideWorkout ? paceTargetGap(workout.progress, workout.progress?.currentSegment) : null}
            pauseSummary={session.sessionState === 'paused' ? rowSoFar(ride.currentSession) : null}
            onSettings={openSettings}
            strokeLog={ride.strokeLog}
            strokeVersion={ride.strokeVersion}
            splitTarget={workout.current ? targetSplitOf(workout.progress?.currentSegment) : null}
            target={hudTarget}
            totalStrokes={session.activeRowerType === 'smartrow' ? ride.reading?.strokes ?? null : ride.pm5Data?.strokeCount ?? null}
            forceCurve={session.activeRowerType === 'smartrow' ? smartRowCurve : ride.pm5Data?.forceCurve ?? null}
            {forceCurveOnPhones}
            onWaterShare={ride.onWaterShare}
            presence={raceLinked ? null : presenceMark(presenceStatus, drawnLiveRowers.length, { demo: session.isDemoMode })}
            liveRowers={raceLinked || presenceStatus === 'off' ? [] : liveRowersView.rows}
            liveRowerColours={liveRowersView.colours}
            liveRowerNote={raceLinked || presenceStatus === 'off' ? null : liveRowersView.note}
            pinnedRowerId={ride.pinnedPlayerId}
            onPinRower={(id) => ride.pinRower(id)}
            lap={ride.effectiveLoop.enabled && routes.selectedRoute
              ? {
                  currentLap: currentLap(
                    ride.currentSession.distance,
                    routes.selectedRoute.distance * 1000,
                  ),
                  completed: ride.laps,
                }
              : null}
          />
        </div>
      </div>
    </div>
  {:else}
    <!-- No active session: the bare canvas host, so a direct visit still shows
         the `.rower3d-canvas-container` the non-3D specs assert around.
         We deliberately omit `attach` here — a direct visit without a session
         should not kick the engine or probe WebGPU; AC11's screen fires only
         once a ride would actually need to render. -->
    <Canvas3DHost />
  {/if}
</main>

<style>
  /* #1315 FR3 — the PM5 is on Just Row. Top centre, under the start call. */
  .activity-pm5-notice {
    position: absolute;
    top: 4.5rem;
    left: 50%;
    transform: translateX(-50%);
    z-index: 30;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    max-width: min(90%, 32rem);
    margin: 0;
    padding: 0.4rem 0.4rem 0.4rem 0.9rem;
    border-radius: 999px;
    background: rgba(10, 14, 20, 0.85);
    color: #fde68a;
    font-size: 0.875rem;
  }

  .activity-pm5-notice-close {
    min-width: 44px;
    min-height: 44px;
    border: none;
    background: transparent;
    color: inherit;
    cursor: pointer;
  }

  /* The "needs WebGPU" screen sits on top of the stage so the specs that
     assert around `.rower3d-canvas-container` still find it, and the
     user still sees the message plus the back link above everything. */
  .activity-webgpu-unsupported-overlay {
    position: absolute;
    inset: 0;
    z-index: 50;
    display: flex;
  }

  .activity-webgpu-unsupported-overlay :global(.webgpu-unsupported) {
    flex: 1;
  }

  /* #584 FR1 — device-lost banner. Sits above the (frozen) scene so the
     rower sees a reason for the stall; the row underneath stays recorded.
     Positioned at the top of the stage so the HUD at the bottom stays
     readable through the loss event. */
  .activity-device-lost-banner {
    position: absolute;
    top: 16px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 60;
    padding: 10px 18px;
    border-radius: 8px;
    font-size: 14px;
    font-weight: 600;
    color: #fff;
    text-align: center;
    max-width: calc(100% - 32px);
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
  }
  .activity-device-lost-banner--restoring {
    background: rgba(217, 119, 6, 0.95);
  }
  .activity-device-lost-banner--failed {
    background: rgba(185, 28, 28, 0.95);
  }
</style>
