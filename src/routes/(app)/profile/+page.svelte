<!--
  Profile screen (#777). A thin shell: the sections and their stores live on
  ProfilePage, which is unit-tested; this file only supplies the base path,
  the layout's way to open the gear panel (#1523 FR7) and the Devices section
  that needs the app's session store (#1627 FR1).
-->
<script lang="ts">
  import { base } from '$app/paths';
  import ProfilePage from '$lib/ui/ProfilePage.svelte';
  import { getOpenSettings } from '$lib/ui/settingsContext';
  import { getSessionStore } from '$lib/ui/sessionContext';
  import { getAuth } from '$lib/ui/authContext';
  import { sharedDevicePreferences } from '$lib/ui/devicePreferences.svelte';
  import { lastDragFactorFor } from '$lib/ui/lastDragFactor';
  import DeviceSetup from '$lib/ui/DeviceSetup.svelte';

  const openSettings = getOpenSettings();
  // #1627 FR1 — the Devices section reads and drives the app's live session.
  const session = getSessionStore();
  const auth = getAuth();
  const devicePrefs = sharedDevicePreferences();
</script>

<ProfilePage backHref={`${base}/`} onOpenSettings={openSettings}>
  {#snippet devices()}
    <DeviceSetup
      prefs={devicePrefs}
      {session}
      variant="profile"
      gender={auth.user?.gender}
      lastDragFactor={lastDragFactorFor(auth.user?.id)}
    />
  {/snippet}
</ProfilePage>
