<!--
  My races (#1432, RR-15c). A thin shell: the list is unit-tested; this
  file supplies the client, the sign-in and navigation.
-->
<script lang="ts">
  import { base } from '$app/paths';
  import { goto } from '$app/navigation';
  import MyRaces from '$lib/ui/MyRaces.svelte';
  import { createMyRacesClient } from '$lib/adapters/myRacesClient';
  import { readApiBaseUrl } from '$lib/adapters/apiBaseUrl';
  import { authService } from '$lib/adapters/authService';
  import { getAuth } from '$lib/ui/authContext';

  const auth = getAuth();
  const apiBase = readApiBaseUrl();
  const client = apiBase ? createMyRacesClient({ baseUrl: apiBase, getToken: () => authService.getAccessToken() }) : null;
</script>

<MyRaces onSignIn={() => void auth.login()} raceHref={`${base}/race`} {client} signedIn={auth.isAuthenticated} onOpenRace={(id) => void goto(`${base}/race?id=${encodeURIComponent(id)}`)} />
