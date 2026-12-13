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

<fieldset class="water-state-picker route-option-picker" data-testid="route-config-water-state">
  <legend class="water-state-picker-legend route-option-picker__legend">Water</legend>
  <div class="water-state-picker-options route-option-picker__options" role="radiogroup" aria-label="Water">
    {#each WATER_STATES as option (option)}
      <button
        type="button"
        role="radio"
        aria-checked={choice === option}
        class="water-state-picker-option route-option-picker__option{choice === option ? ' is-selected' : ''}"
        data-testid={`water-state-option-${option}`}
        onclick={() => onChange(option)}
      >
        {waterStateLabel(option)}
      </button>
    {/each}
  </div>
</fieldset>

