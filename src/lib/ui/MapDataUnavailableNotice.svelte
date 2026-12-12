<!--
  #1181 FR4 — before the start, when the live map pipeline (Overpass +
  Open-Meteo) could not reach a mapped-course result and the Row screen is
  about to row the synthetic fallback scenery, the rower is told so and
  offered a Retry. Without this, the rower looked at a generic canal
  through empty lawn with no indication the real-world data had failed
  (#1181 context: Charles River course 142, 10 Dec 2026).

  Hidden once the row has started (`phase === 'rowing'`); suppressed while
  the enrichment is still loading or while the Retry request is in flight,
  so the notice does not flicker between tries.
-->
<script lang="ts">
  interface Props {
    /**
     * True when the latest enrichment for the selected route resolved to
     * the synthetic fallback (water shape, buildings and crossings are the
     * generic ones). Driven from `enrichmentSourceOf(enrichment) ===
     * 'fallback'` so an `osm-no-elevation` enrichment — real water, no
     * relief — does not trigger the notice: that case still reads as the
     * course it claims to be.
     */
    isFallback: boolean;
    /**
     * #1297 — the water is real but the buildings and land-use query failed,
     * so the banks are bare. A quieter message, the same Retry.
     */
    isSceneryMissing?: boolean;
    /** The enrichment request is in flight; suppress the notice. */
    isLoading: boolean;
    /** The row has started; the notice has no place over the row. */
    hasStarted: boolean;
    /** Fired by the Retry control. */
    onRetry: () => void;
  }
  let { isFallback, isSceneryMissing = false, isLoading, hasStarted, onRetry }: Props = $props();
  const visible = $derived((isFallback || isSceneryMissing) && !isLoading && !hasStarted);
</script>

{#if visible}
  <div class="map-data-unavailable" role="status" aria-live="polite" data-testid="map-data-unavailable">
    <p class="map-data-unavailable__message">
      {#if isFallback}
        Map data unavailable: rowing with simple scenery.
      {:else}
        Buildings and land unavailable: rowing with the river only.
      {/if}
    </p>
    <button type="button" class="map-data-unavailable__retry" onclick={onRetry}>
      Retry
    </button>
  </div>
{/if}

<style>
  .map-data-unavailable {
    position: absolute;
    top: 1rem;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.5rem 0.9rem;
    border-radius: 999px;
    background: rgba(0, 0, 0, 0.55);
    border: 1px solid rgba(255, 255, 255, 0.18);
    color: #f5f5f5;
    font-size: 0.9rem;
    z-index: 5;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
  }

  .map-data-unavailable__message {
    margin: 0;
  }

  .map-data-unavailable__retry {
    appearance: none;
    border: 1px solid rgba(255, 255, 255, 0.35);
    border-radius: 999px;
    padding: 0.25rem 0.75rem;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  .map-data-unavailable__retry:hover,
  .map-data-unavailable__retry:focus-visible {
    background: rgba(255, 255, 255, 0.12);
    outline: none;
  }
</style>
