<!--
  My races (#1432, RR-15c). A thin shell: the list is unit-tested; this
  file supplies the client, the sign-in and navigation, and the regatta
  events entered (#1526 UX-18 FR3).
-->
<script lang="ts">
  import { base } from '$app/paths';
  import { goto } from '$app/navigation';
  import MyRaces from '$lib/ui/MyRaces.svelte';
  import { createMyRacesClient } from '$lib/adapters/myRacesClient';
  import { createRegattaEventClient } from '$lib/adapters/regattaEventClient';
  import { RegattaEventStore } from '$lib/ui/regattaEventStore.svelte';
  import { readApiBaseUrl } from '$lib/adapters/apiBaseUrl';
  import { authService } from '$lib/adapters/authService';
  import { getAuth } from '$lib/ui/authContext';

  const auth = getAuth();
  const apiBase = readApiBaseUrl();
  const client = apiBase ? createMyRacesClient({ baseUrl: apiBase, getToken: () => authService.getAccessToken() }) : null;
  const events = new RegattaEventStore(apiBase ? createRegattaEventClient({ baseUrl: apiBase, getToken: () => authService.getAccessToken() }) : null);
  $effect(() => {
    if (auth.isAuthenticated) void events.loadMine();
  });
</script>

<MyRaces
  onSignIn={() => void auth.login()}
  raceHref={`${base}/race`}
  {client}
  signedIn={auth.isAuthenticated}
  onOpenRace={(id) => void goto(`${base}/race?id=${encodeURIComponent(id)}`)}
  myEvents={events.myEvents}
  onOpenEvent={(id) => void goto(`${base}/race/event?id=${encodeURIComponent(id)}`)}
/>
