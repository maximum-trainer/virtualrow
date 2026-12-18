<!-- Test fixture (#1523): provides (or not) the settings opener, then reads it back. -->
<script lang="ts">
  import { provideOpenSettings, getOpenSettings } from '../../lib/ui/settingsContext';

  const props: { open?: () => void; onRead: (fn: (() => void) | undefined) => void } = $props();
  // svelte-ignore state_referenced_locally
  if (props.open) provideOpenSettings(props.open);
  // svelte-ignore state_referenced_locally
  props.onRead(getOpenSettings());
</script>
