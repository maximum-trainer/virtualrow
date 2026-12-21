<!--
  Race screen (#1143). A thin shell: the lobby and its store are unit-tested;
  this file supplies the route, the signed-in rower and the navigation.
-->
<script lang="ts">
  import { base } from '$app/paths';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import RaceLobby from '$lib/ui/RaceLobby.svelte';
  import { sharedRaceStore } from '$lib/ui/sharedRaceStore';
  import { getAuth } from '$lib/ui/authContext';
  import { getRoutesStore } from '$lib/ui/routesContext';
  import { getRideSession } from '$lib/ui/rideSessionContext';
  import { raceLanesFor } from '$lib/ui/raceWater';
  import { CrewPreferenceStore } from '$lib/ui/useCrewPreference.svelte';
  import { RowerAppearanceStore } from '$lib/ui/useRowerAppearance.svelte';
  import { resolveCrew } from '$lib/scene/crewModel';
  import { presenceAppearanceFromPreference } from '$lib/renderer/plan/crewPalette';
  import { Effect, Either } from 'effect';
  import { authService } from '$lib/adapters/authService';
  import { readApiBaseUrl } from '$lib/adapters/apiBaseUrl';
  import { createRegattaEventClient } from '$lib/adapters/regattaEventClient';
  import { RegattaEventStore } from '$lib/ui/regattaEventStore.svelte';
  import { RankingsService } from '$lib/adapters/rankingsService';
  import { getSessionStore } from '$lib/ui/sessionContext';
  import { testSeamsEnabled } from '$lib/deployEnv';
  import { sharedDevicePreferences } from '$lib/ui/devicePreferences.svelte';
  import { startDecision } from '$lib/domain/devicePreferences';
  import { requestStartOnArrival } from '$lib/ui/startOnArrival';
  import { endSimulatedRace, startPracticeRace } from '$lib/entry/raceSimulator';
  import { loadSummaries } from '$lib/adapters/localStorageWorkoutStore';
  import { myRecentPace, type PracticeInput } from '$lib/ui/practiceRace';

  const auth = getAuth();
  const routes = getRoutesStore();
  const session = getSessionStore();
  const store = sharedRaceStore();
  // #1526 (UX-18) FR1 — public regatta events taking entries, listed with the open races.
  const apiBase = readApiBaseUrl();
  const events = new RegattaEventStore(apiBase ? createRegattaEventClient({ baseUrl: apiBase, getToken: () => authService.getAccessToken() }) : null);
  $effect(() => {
    if (auth.isAuthenticated && !raceId) void events.loadOpen();
  });
  const raceId = $derived(page.url.searchParams.get('id'));
  // #1514 (UX-06) FR4 — "My row": this race's row, when it was rowed on this device.
  const rideSession = getRideSession();
  const myRow = $derived(raceId && rideSession.hasRaceRow(raceId) ? () => rideSession.reopenRaceRow(raceId) : null);
  // #1525 (UX-17) FR3 — and its 500 m splits.
  const mySplits = $derived(raceId ? rideSession.raceRowSplits(raceId) : null);
  // #1407 (RR-10) FR5 — the others see my kit, crew and boat, as on the row screen.
  const crewPreference = new CrewPreferenceStore();
  const rowerAppearance = new RowerAppearanceStore();
  const appearance = $derived(
    presenceAppearanceFromPreference(
      rowerAppearance.appearance,
      resolveCrew(auth.user?.gender ?? null, crewPreference.preference) === 'female' ? 'female' : 'male',
    ),
  );

  // #1413 (RR-16) FR5 — the birth year on the rankings profile, if the rower
  // opted in there, suggests the masters category.
  let birthYear = $state<number | null>(null);
  $effect(() => {
    if (!auth.isAuthenticated) return;
    const rankings = new RankingsService({ getAccessToken: () => authService.getAccessToken() });
    void Effect.runPromise(Effect.either(rankings.membership())).then((out) => {
      if (Either.isRight(out) && out.right) birthYear = out.right.birthYear;
    });
  });

  // #1516 (UX-08) — a practice race against bots on the picked route, for anyone.
  const myPaceS500 = $derived(auth.user ? myRecentPace(loadSummaries(auth.user.id)) : null);
  let practiceStarting = $state(false);
  const practice = (input: PracticeInput) => {
    const route = routes.selectedRoute;
    if (!route) return;
    practiceStarting = true;
    void startPracticeRace(store, input, { id: route.id, name: route.name }).then((id) => {
      practiceStarting = false;
      if (id) void goto(`${base}/race?id=${encodeURIComponent(id)}`);
    });
  };
  // Back on the lobby with no race: a finished practice hands the store back to the server.
  $effect(() => {
    if (store.simulated && !store.race && !raceId && !practiceStarting) endSimulatedRace(store);
  });

  const ride = () => {
    const race = store.race;
    if (!race) return;
    // The host's route is the course; a joiner rows it too.
    if (routes.selectedRoute?.id !== race.routeId) {
      const known = routes.routes.find((r) => r.id === race.routeId);
      if (!known) {
        store.error = `Add “${race.routeName}” on the Routes screen to race on it.`;
        return;
      }
      routes.selectRoute(known);
    }
    // #1510 UX-02 FR3 — already rowing: back to the water.
    if (session.sessionActive) {
      void goto(`${base}/row`);
      return;
    }
    // #1627 FR7 — with every device the athlete uses connected, straight
    // onto the water. Otherwise the Row screen opens with the devices pop-up
    // up (its start-on-arrival), so a racer is never put on the start line
    // without a machine, and can still close it for the demo row.
    const decision = startDecision({
      prefs: devicePrefs.prefs,
      rowerConnected: session.selectedRowerConnected,
      hrConnected: session.hrConnected,
    });
    if (decision === 'start') {
      session.startWorkout(routes.selectedRoute, !auth.isAuthenticated && !testSeamsEnabled());
      return;
    }
    requestStartOnArrival();
    void goto(`${base}/`);
  };

  const devicePrefs = sharedDevicePreferences();
</script>

<RaceLobby
  onSignIn={() => void auth.login()}
  {store}
  signedIn={auth.isAuthenticated || store.simulated}
  route={routes.selectedRoute ? { id: routes.selectedRoute.id, name: routes.selectedRoute.name, lengthM: routes.selectedRoute.distance * 1000 } : null}
  {raceId}
  linkFor={(id) => `${page.url.origin}${base}/race?id=${encodeURIComponent(id)}`}
  defaultName={auth.user?.name ?? 'Sculler'}
  onRide={ride}
  onPickRoute={() => void goto(`${base}/search?pick=race`)}
  lanesFor={(d) => raceLanesFor(routes.selectedRoute, routes.selectedRoute ? routes.routeEnrichments[routes.selectedRoute.id] : null, d)}
  onMyRow={myRow}
  {mySplits}
  onOpenRace={(id) => void goto(`${base}/race?id=${encodeURIComponent(id)}`)}
  myRacesHref={`${base}/race/mine`}
  openEvents={events.openEvents}
  onOpenEvent={(id) => void goto(id ? `${base}/race/event?id=${encodeURIComponent(id)}` : `${base}/race/event`)}
  {appearance}
  {birthYear}
  onPractice={practice}
  {myPaceS500}
/>
