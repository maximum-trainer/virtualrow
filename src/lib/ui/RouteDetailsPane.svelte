<!--
  Route-details pane (#821). Lives on `/search`: fills in when the rower picks
  a route from the map or drawer and holds every pre-row choice that used to
  sit on the main screen — ghost opponent and loop target — so the row is set
  up before the rower commits.

  Takes `.route-info-overlay`'s visual language (D7) so `/search` and `/` match.
  LoopConfigPanel comes along restyled as a sibling of GhostPicker (D6).
  Clicking "Row this route" (data-testid `route-detail-row`, preserved from the
  modal it replaces) selects the route and navigates to `/`, where the start
  controls live.
-->
<script lang="ts">
  import type { WaterRoute } from '../types/index';
  import type { GhostChoice } from './ghostChoice';
  import type { RideSessionStore } from './rideSession.svelte';
  import {
    externalDistanceNote,
    formatRouteDistanceKm,
    geometryProvenanceBadge,
  } from '../utils/geometryProvenance';
  import { OUTLINE_ONLY_TAG } from '../adapters/routeService';
  import GhostPicker from './GhostPicker.svelte';
  import LoopConfigPanel from './LoopConfigPanel.svelte';
  import RouteThumbnail from './RouteThumbnail.svelte';

  interface Props {
    route: WaterRoute | null;
    ride: RideSessionStore;
    ghostChoice: GhostChoice;
    onGhostChange: (choice: GhostChoice) => void;
    hasBest: boolean;
    bestPace: number | null;
    /** #822 NFR3: guests get the outline without an OSM tile behind it. */
    showBackdrop?: boolean;
    onStartRow: () => void;
  }

  let {
    route,
    ride,
    ghostChoice,
    onGhostChange,
    hasBest,
    bestPace,
    showBackdrop = true,
    onStartRow,
  }: Props = $props();

  function routeGeometrySource(r: WaterRoute): WaterRoute['geometrySource'] {
    if (r.geometrySource) return r.geometrySource;
    return r.tags?.includes(OUTLINE_ONLY_TAG) ? 'gate-chain' : undefined;
  }

  const provenance = $derived(route ? geometryProvenanceBadge(routeGeometrySource(route)) : null);
  const extNote = $derived(route ? externalDistanceNote(route) : null);
</script>

{#if route}
  <aside
    class="route-info-overlay route-details-pane"
    data-testid="route-details-pane"
    aria-labelledby="route-details-pane-title"
  >
    <div class="route-info-header">
      <h2 id="route-details-pane-title">{route.name}</h2>
      <p class="route-location">📍 {route.location}</p>
    </div>

    <div class="route-meta-compact">
      <span class="meta-badge">
        📏 {formatRouteDistanceKm(route.distance)}
      </span>
      {#if extNote}
        <span
          class="meta-badge meta-badge--external-distance"
          title="rownative measures a course as straight lines between its gates, so it reads short on a course that bends."
        >
          {extNote}
        </span>
      {/if}
      <span class="meta-badge">
        ⏱️ {route.estimatedTime} min
      </span>
      <span class="meta-badge badge-{route.difficulty}">
        {route.difficulty}
      </span>
      {#if provenance}
        <span class="meta-badge meta-badge--{provenance.modifier}" title={provenance.title}>
          {provenance.label}
        </span>
      {/if}
    </div>

    {#if route.coordinates.length >= 2}
      <RouteThumbnail
        coordinates={route.coordinates}
        width={600}
        height={180}
        class="route-details-pane__outline"
        {showBackdrop}
      />
    {:else}
      <div class="route-details-pane__outline" aria-hidden="true"></div>
    {/if}

    <GhostPicker
      value={ghostChoice}
      onChange={onGhostChange}
      {hasBest}
      {bestPace}
    />

    <LoopConfigPanel {ride} />

    <button
      type="button"
      class="btn btn-start-workout route-details-pane__row"
      data-testid="route-detail-row"
      onclick={onStartRow}
    >
      ▶ Row this route
    </button>

    <p
      class="route-details-pane__attribution"
      data-testid="route-detail-attribution"
    >
      Route outline rendered from ©
      <a
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noopener noreferrer"
      >
        OpenStreetMap
      </a>
      contributors.
    </p>
  </aside>
{/if}

<style>
  .route-details-pane {
    /* Width constraint so the pane sits as a column alongside the map-primary
       layout; the enclosing grid still stacks it below on narrow viewports. */
    max-width: 640px;
  }

  :global(.route-details-pane__outline) {
    display: block;
    width: 100%;
    height: 180px;
    background: var(--surface-2, var(--color-bg-card, #0f1114));
    border-radius: var(--radius-control, 6px);
  }

  .route-details-pane__row {
    width: 100%;
  }

  .route-details-pane__attribution {
    margin: 0;
    font-size: 11px;
    color: var(--color-text-secondary, #a7adb3);
    text-align: right;
  }

  .route-details-pane__attribution a {
    color: inherit;
    text-decoration: underline;
  }
</style>
