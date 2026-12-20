<!--
  GraphicsQualityPicker (#455 FR5, ported to Svelte for #542 P1). Lets a rower
  overrule the engine's guess about their graphics card (#224 4G). DOM, class
  names, roles, titles and copy kept verbatim vs the pre-#542 component so the
  Playwright selectors keep resolving.
-->
<script lang="ts">
  import { GRAPHICS_QUALITY_OPTIONS, type GraphicsQuality } from './graphicsQuality.svelte';
  import './GraphicsQualityPicker.css';

  interface Props {
    quality: GraphicsQuality;
    onChange: (quality: GraphicsQuality) => void;
    /** #1603 FR1 — under Auto, the tier it picked (`autoTierStatus`). */
    autoStatus?: string | undefined;
    /** #1603 FR2 — forget the measured tier so the next row checks the device again. */
    onRecheck?: (() => void) | undefined;
  }

  let { quality, onChange, autoStatus = undefined, onRecheck = undefined }: Props = $props();
</script>

<fieldset class="graphics-quality">
  <legend class="graphics-quality-legend">Graphics</legend>
  <div class="graphics-quality-options" role="radiogroup" aria-label="Graphics quality">
    {#each GRAPHICS_QUALITY_OPTIONS as option (option.value)}
      <button
        type="button"
        role="radio"
        aria-checked={quality === option.value}
        title={option.hint}
        class="graphics-quality-option{quality === option.value ? ' is-selected' : ''}"
        onclick={() => onChange(option.value)}
      >
        {option.label}
      </button>
    {/each}
  </div>
  {#if quality === 'auto' && autoStatus}
    <div class="graphics-quality-auto">
      <p class="graphics-quality-status" data-testid="graphics-auto-status" aria-live="polite">{autoStatus}</p>
      {#if onRecheck}
        <button type="button" class="graphics-quality-recheck" data-testid="graphics-recheck" onclick={() => onRecheck?.()}>
          Check this device again
        </button>
      {/if}
    </div>
  {/if}
</fieldset>
