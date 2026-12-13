<!--
  #438 FR6 — how many people are rowing this route now, on its Routes-screen
  card. Reads the shared PresenceCountsStore the screen binds while open.
-->
<script lang="ts">
  import type { PresenceCountsStore } from './presenceCountsStore.svelte';
  import { presenceCountView } from './presenceCountView';

  let { store, routeId }: { store: PresenceCountsStore; routeId: string } = $props();

  const view = $derived(presenceCountView(store.status, routeId));
</script>

{#if view.kind !== 'hidden'}
  <span
    class="route-presence-count route-presence-count--{view.kind}"
    data-testid="route-presence-count"
    data-state={view.kind}
    data-route-id={routeId}
    title={view.kind === 'no-data' ? 'Live rower count unavailable' : 'Rowers on this route now'}
  >{view.text}</span>
{/if}

<style>
  .route-presence-count {
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--color-text, inherit);
  }
  .route-presence-count--zero {
    opacity: 0.55;
    font-weight: 400;
  }
  .route-presence-count--no-data {
    opacity: 0.55;
    font-style: italic;
    font-weight: 400;
  }
</style>
