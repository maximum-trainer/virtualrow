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
  import type { C2PushPreferenceStore } from '../../lib/adapters/c2PushPreferenceStore';
  import type { StravaAuthService } from '../../lib/adapters/stravaAuthService';
  import type { StravaPushPreferenceStore } from '../../lib/adapters/stravaPushPreferenceStore';
  import ProfilePage from '../../lib/ui/ProfilePage.svelte';

  const props: {
    store: AuthStore;
    backHref?: string;
    crew?: CrewPreferenceStore;
    rowerAppearance?: RowerAppearanceStore;
    c2Service?: C2AuthService;
    c2Pref?: C2PushPreferenceStore;
    stravaService?: StravaAuthService;
    stravaPref?: StravaPushPreferenceStore;
    links?: { subscribe(listener: () => void): () => void };
    onOpenSettings?: () => void;
  } = $props();
  // svelte-ignore state_referenced_locally
  setAuth(props.store);
</script>

<ProfilePage
  backHref={props.backHref}
  crew={props.crew}
  rowerAppearance={props.rowerAppearance}
  c2Service={props.c2Service}
  c2Pref={props.c2Pref}
  stravaService={props.stravaService}
  stravaPref={props.stravaPref}
  links={props.links ?? { subscribe: () => () => {} }}
  onOpenSettings={props.onOpenSettings}
/>
