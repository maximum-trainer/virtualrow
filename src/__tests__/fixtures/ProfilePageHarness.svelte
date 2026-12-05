<!--
  Test fixture (#777): provides a given AuthStore via the Svelte auth context
  and renders ProfilePage, so a unit test drives it through real context
  resolution. Lives under src/__tests__ (coverage-excluded).
-->
<script lang="ts">
  import { setAuth } from '../../lib/ui/authContext';
  import type { AuthStore } from '../../lib/ui/auth.svelte';
  import type { CrewPreferenceStore } from '../../lib/ui/useCrewPreference.svelte';
  import type { RowerAppearanceStore } from '../../lib/ui/useRowerAppearance.svelte';
  import type { C2AuthService } from '../../lib/adapters/c2AuthService';
  import ProfilePage from '../../lib/ui/ProfilePage.svelte';

  const props: {
    store: AuthStore;
    backHref?: string;
    crew?: CrewPreferenceStore;
    rowerAppearance?: RowerAppearanceStore;
    c2Service?: C2AuthService;
  } = $props();
  // svelte-ignore state_referenced_locally
  setAuth(props.store);
</script>

<ProfilePage
  backHref={props.backHref}
  crew={props.crew}
  rowerAppearance={props.rowerAppearance}
  c2Service={props.c2Service}
/>
