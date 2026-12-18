<!--
  Profile screen (#777). A thin shell: the sections and their stores live on
  ProfilePage, which is unit-tested; this file only supplies the base path and
  the layout's way to open the gear panel (#1523 FR7).
-->
<script lang="ts">
  import { base } from '$app/paths';
  import ProfilePage from '$lib/ui/ProfilePage.svelte';
  import { getOpenSettings } from '$lib/ui/settingsContext';

  const openSettings = getOpenSettings();
</script>

<ProfilePage backHref={`${base}/`} onOpenSettings={openSettings} />
