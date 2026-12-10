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

<fieldset class="season-picker" data-testid="route-config-season">
  <legend class="season-picker-legend">Season</legend>
  <div class="season-picker-options" role="radiogroup" aria-label="Season">
    {#each SEASON_CHOICES as option (option)}
      <button
        type="button"
        role="radio"
        aria-checked={choice === option}
        class="season-picker-option{choice === option ? ' is-selected' : ''}"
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
  .season-picker-options {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .season-picker-option {
    padding: 0.4rem 0.7rem;
    border-radius: var(--radius-control, 6px);
    border: 1px solid var(--border-color, #2a2f36);
    background: var(--color-bg-card, #0f1114);
    color: inherit;
    cursor: pointer;
    font-size: 0.9rem;
  }
  .season-picker-option.is-selected {
    border-color: var(--color-accent, #4ea1ff);
    background: var(--color-accent-dim, #16314a);
  }
  .season-picker-resolved {
    color: var(--color-text-secondary, #a7adb3);
  }
</style>
