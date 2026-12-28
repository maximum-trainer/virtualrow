<!--
  Test fixture (#1674): provides an AuthStore via the auth context and renders
  TrainingPage with its test seams. Lives under src/__tests__ (coverage-excluded).
-->
<script lang="ts">
  import { setAuth } from '../../lib/ui/authContext';
  import type { AuthStore } from '../../lib/ui/auth.svelte';
  import TrainingPage from '../../lib/ui/TrainingPage.svelte';
  import type { ComponentProps } from 'svelte';

  const { store, ...rest }: { store: AuthStore } & ComponentProps<typeof TrainingPage> = $props();
  // svelte-ignore state_referenced_locally
  setAuth(store);
</script>

<TrainingPage {...rest} />
