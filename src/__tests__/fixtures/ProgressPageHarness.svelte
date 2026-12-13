<!--
  Test fixture (#1144): provides an AuthStore via the auth context and renders
  ProgressPage with its test seams. Lives under src/__tests__ (coverage-excluded).
-->
<script lang="ts">
  import { setAuth } from '../../lib/ui/authContext';
  import type { AuthStore } from '../../lib/ui/auth.svelte';
  import ProgressPage from '../../lib/ui/ProgressPage.svelte';
  import type { ComponentProps } from 'svelte';

  const { store, ...rest }: { store: AuthStore } & ComponentProps<typeof ProgressPage> = $props();
  // svelte-ignore state_referenced_locally
  setAuth(store);
</script>

<ProgressPage {...rest} />
