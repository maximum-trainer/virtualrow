<!--
  SeasonPicker (#1185 FR5). Follows ConditionsPicker: buttons with role="radio"
  for Auto / Spring / Summer / Autumn / Winter. `Auto` resolves against today
  and the route's latitude; the resolved season is shown alongside.
-->
<script lang="ts">
  import {
    SEASON_CHOICES,
    type Season,
    type SeasonChoice,
  } from './seasonChoiceStore.svelte';

  interface Props {
    choice: SeasonChoice;
    /** What `auto` resolved to, so the panel can say what the date decided. */
    resolved: Season;
    onChange: (choice: SeasonChoice) => void;
  }

  let { choice, resolved, onChange }: Props = $props();

  const label = (c: SeasonChoice): string =>
    c === 'auto' ? 'Auto' : c.charAt(0).toUpperCase() + c.slice(1);
</script>

<fieldset class="season-picker route-option-picker" data-testid="route-config-season">
  <legend class="season-picker-legend route-option-picker__legend">Season</legend>
  <div class="season-picker-options route-option-picker__options" role="radiogroup" aria-label="Season">
    {#each SEASON_CHOICES as option (option)}
      <button
        type="button"
        role="radio"
        aria-checked={choice === option}
        class="season-picker-option route-option-picker__option{choice === option ? ' is-selected' : ''}"
        data-testid={`season-option-${option}`}
        onclick={() => onChange(option)}
      >
        {label(option)}
        {#if option === 'auto' && choice === 'auto'}
          <span class="season-picker-resolved"> ({label(resolved)})</span>
        {/if}
      </button>
    {/each}
  </div>
</fieldset>

<style>
  .season-picker-resolved {
    font-weight: 400;
    opacity: 0.8;
  }
</style>
