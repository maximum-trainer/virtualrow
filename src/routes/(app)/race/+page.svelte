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
  import { raceLanesFor } from '$lib/ui/raceWater';

  const auth = getAuth();
  const routes = getRoutesStore();
  const store = sharedRaceStore();
  const raceId = $derived(page.url.searchParams.get('id'));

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
    void goto(`${base}/`);
  };
</script>

<RaceLobby
  {store}
  signedIn={auth.isAuthenticated || store.simulated}
  route={routes.selectedRoute ? { id: routes.selectedRoute.id, name: routes.selectedRoute.name } : null}
  {raceId}
  linkFor={(id) => `${page.url.origin}${base}/race?id=${encodeURIComponent(id)}`}
  defaultName={auth.user?.name ?? 'Sculler'}
  onRide={ride}
  onPickRoute={() => void goto(`${base}/search`)}
  lanesFor={(d) => raceLanesFor(routes.selectedRoute, routes.selectedRoute ? routes.routeEnrichments[routes.selectedRoute.id] : null, d)}
  onOpenRace={(id) => void goto(`${base}/race?id=${encodeURIComponent(id)}`)}
/>
