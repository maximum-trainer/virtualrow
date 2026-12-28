<!--
  PlaceCaption (#1146 FR6) — the real name of the bridge or rowing club the
  rower is nearing, faded in on the HUD (maintainer's pick, 12-11: HUD caption plus
  route-map labels). `captionAt` (scenery/namedPlaces.ts) decides which
  place, if any; this only shows it. `aria-live` so a screen reader hears it.
-->
<script lang="ts">
  import { fade } from 'svelte/transition';
  import type { NamedPlace } from '../scenery/namedPlaces';

  interface Props {
    place: NamedPlace | null;
  }

  let { place }: Props = $props();
</script>

{#key place?.name}
  {#if place}
    <div
      class="place-caption"
      role="status"
      aria-live="polite"
      data-testid="place-caption"
      data-kind={place.kind}
      transition:fade={{ duration: 600 }}
    >
      <span class="place-caption-kind">{place.kind === 'bridge' ? 'Bridge' : 'Rowing club'}</span>
      <span class="place-caption-name">{place.name}</span>
    </div>
  {/if}
{/key}

<style>
  .place-caption {
    position: absolute;
    top: 64px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 40;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 6px 14px;
    border-radius: 8px;
    background: rgba(15, 23, 42, 0.55);
    color: #fff;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
    pointer-events: none;
    max-width: calc(100% - 32px);
    text-align: center;
  }
  .place-caption-kind {
    font-size: 12px; /* the 12 px HUD floor (#1251 D3) */
    letter-spacing: 0.08em;
    text-transform: uppercase;
    opacity: 0.8;
  }
  .place-caption-name {
    font-size: 18px;
    font-weight: 600;
  }
</style>
