<!--
  Regatta event screen (#1431, RR-15b). A thin shell: the panel and its store
  are unit-tested; this file supplies the route, the rower and navigation.
-->
<script lang="ts">
  import { base } from '$app/paths';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import RegattaEventPanel from '$lib/ui/RegattaEventPanel.svelte';
  import { RegattaEventStore } from '$lib/ui/regattaEventStore.svelte';
  import { createRegattaEventClient } from '$lib/adapters/regattaEventClient';
  import { readApiBaseUrl } from '$lib/adapters/apiBaseUrl';
  import { authService } from '$lib/adapters/authService';
  import { getAuth } from '$lib/ui/authContext';
  import { getRoutesStore } from '$lib/ui/routesContext';
  import { loadProgress } from '$lib/adapters/progressStore';

  const auth = getAuth();
  const routes = getRoutesStore();
  const apiBase = readApiBaseUrl();
  const store = new RegattaEventStore(apiBase ? createRegattaEventClient({ baseUrl: apiBase, getToken: () => authService.getAccessToken() }) : null);
  const eventId = $derived(page.url.searchParams.get('id'));
  // #1526 (UX-18) FR5 — the seeding time offered from my 2,000 m personal best (Progress).
  const seedSuggestionSeconds = $derived(
    auth.user ? (loadProgress(auth.user.id)?.bests.find((b) => b.pieceId === '2k')?.seconds ?? null) : null,
  );
</script>

<RegattaEventPanel
  onSignIn={() => void auth.login()}
  {store}
  signedIn={auth.isAuthenticated}
  {eventId}
  route={routes.selectedRoute ? { id: routes.selectedRoute.id, name: routes.selectedRoute.name, lengthM: routes.selectedRoute.distance * 1000 } : null}
  defaultName={auth.user?.name ?? 'Sculler'}
  linkFor={(id) => `${page.url.origin}${base}/race/event?id=${encodeURIComponent(id)}`}
  onOpenRace={(id) => void goto(`${base}/race?id=${encodeURIComponent(id)}`)}
  onCreated={(id) => void goto(`${base}/race/event?id=${encodeURIComponent(id)}`, { replaceState: true })}
  onPickRoute={() => void goto(`${base}/search?pick=event`)}
  raceHref={`${base}/race`}
  {seedSuggestionSeconds}
/>
