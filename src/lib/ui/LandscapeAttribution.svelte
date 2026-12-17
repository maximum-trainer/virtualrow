<!--
  #762 VP-34 FR8 — the credits the landscape layers in use require: OSM for
  land cover and built form, the elevation source for terrain. Nothing while
  every layer is unavailable.
-->
<script lang="ts">
  import { landscapeAttribution, landscapeAttributionShort, type Landscape } from '../adapters/landscapeService';

  let { landscape }: { landscape: Landscape | null | undefined } = $props();
  const credits = $derived(landscapeAttribution(landscape));
  // #1524 (UX-16) FR4 — one line; the full credits in the title (and the gear panel).
  const short = $derived(landscapeAttributionShort(landscape));
</script>

{#if credits.length > 0}
  <p class="landscape-attribution" data-testid="landscape-attribution" title={credits.join(' · ')}>{short}</p>
{/if}

<style>
  /* A strip under the minimap, inside its card (#1251 FR4/FR5): 12px on the
     card's own dark ground, where 11.2px at 0.75 opacity over the map tiles
     could not be read. */
  .landscape-attribution {
    order: 1;
    margin: 0;
    padding: 2px 6px;
    font-size: 0.75rem;
    line-height: 1.25;
    color: rgba(255, 255, 255, 0.92);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
