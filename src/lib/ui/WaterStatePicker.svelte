<!--
  WaterStatePicker (#1146 RV-27 FR5). Follows SeasonPicker: buttons with
  role="radio" for Flat / Light chop / Headwind chop. Drives the breeze in
  the trees, reeds and flags, the waves, and the spray. Cosmetic in Erg mode.
-->
<script lang="ts">
  import { WATER_STATES, waterStateLabel, type WaterState } from './waterStateStore.svelte';

  interface Props {
    choice: WaterState;
    onChange: (choice: WaterState) => void;
  }

  let { choice, onChange }: Props = $props();
</script>

<fieldset class="water-state-picker" data-testid="route-config-water-state">
  <legend class="water-state-picker-legend">Water</legend>
  <div class="water-state-picker-options" role="radiogroup" aria-label="Water">
    {#each WATER_STATES as option (option)}
      <button
        type="button"
        role="radio"
        aria-checked={choice === option}
        class="water-state-picker-option{choice === option ? ' is-selected' : ''}"
        data-testid={`water-state-option-${option}`}
        onclick={() => onChange(option)}
      >
        {waterStateLabel(option)}
      </button>
    {/each}
  </div>
</fieldset>

<style>
  .water-state-picker-options {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .water-state-picker-option {
    padding: 0.4rem 0.7rem;
    border-radius: var(--radius-control, 6px);
    border: 1px solid var(--border-color, #2a2f36);
    background: var(--color-bg-card, #0f1114);
    color: inherit;
    cursor: pointer;
    font-size: 0.9rem;
  }
  .water-state-picker-option.is-selected {
    border-color: var(--color-accent, #4ea1ff);
    background: var(--color-accent-dim, #16314a);
  }
</style>
