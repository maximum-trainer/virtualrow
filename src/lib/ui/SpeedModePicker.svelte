<!--
  SpeedModePicker (#1145 FR2). Erg (default) or On-water for the single
  scull, plus the on-water factor (documented in domain/onWaterMode.ts).
  Sits under the Water picker in Route config: the water state's headwind
  only changes the boat's speed in On-water mode.
-->
<script lang="ts">
  import { MAX_CLASS_FACTOR, MIN_CLASS_FACTOR, SINGLE_SCULL_FACTOR, type SpeedMode } from '../domain/onWaterMode';

  interface Props {
    mode: SpeedMode;
    classFactor: number;
    onModeChange: (mode: SpeedMode) => void;
    onFactorChange: (factor: number) => void;
  }

  let { mode, classFactor, onModeChange, onFactorChange }: Props = $props();
  const OPTIONS: readonly { value: SpeedMode; label: string }[] = [
    { value: 'erg', label: 'Erg' },
    { value: 'on-water', label: 'On-water' },
  ];
</script>

<fieldset class="speed-mode-picker" data-testid="route-config-speed-mode">
  <legend class="speed-mode-picker-legend">Boat speed</legend>
  <div class="speed-mode-picker-options" role="radiogroup" aria-label="Boat speed">
    {#each OPTIONS as option (option.value)}
      <button
        type="button"
        role="radio"
        aria-checked={mode === option.value}
        class="speed-mode-picker-option{mode === option.value ? ' is-selected' : ''}"
        data-testid={`speed-mode-option-${option.value}`}
        onclick={() => onModeChange(option.value)}
      >
        {option.label}
      </button>
    {/each}
  </div>
  {#if mode === 'on-water'}
    <label class="speed-mode-picker-factor">
      Single scull at
      <input
        type="number"
        min={Math.round(MIN_CLASS_FACTOR * 100)}
        max={Math.round(MAX_CLASS_FACTOR * 100)}
        step="1"
        value={Math.round(classFactor * 100)}
        data-testid="speed-mode-factor"
        onchange={(e) => onFactorChange(Number((e.currentTarget as HTMLInputElement).value) / 100)}
      />
      % of erg speed
    </label>
    <p class="speed-mode-picker-note">
      An on-water estimate: {Math.round(SINGLE_SCULL_FACTOR * 100)}% is the elite single's world best against the erg record; club scullers are usually lower. The Water setting's headwind slows the boat too. Logged metres stay on the erg.
    </p>
  {:else}
    <p class="speed-mode-picker-note">The boat moves at your erg pace.</p>
  {/if}
</fieldset>

<style>
  /* Matches the dialog's own fieldsets (Direction, Ghost rowers). */
  .speed-mode-picker {
    margin: 0;
    border: 1px solid var(--border-color, #2a2f36);
    border-radius: var(--radius-control, 6px);
    padding: 0.75rem 1rem;
  }
  .speed-mode-picker-legend {
    padding: 0 0.4rem;
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--color-text-secondary, #a7adb3);
  }
  .speed-mode-picker-options { display: flex; flex-wrap: wrap; gap: 0.4rem; }
  .speed-mode-picker-option {
    padding: 0.4rem 0.7rem;
    border-radius: var(--radius-control, 6px);
    border: 1px solid var(--border-color, #2a2f36);
    background: var(--color-bg-card, #0f1114);
    color: inherit;
    cursor: pointer;
    font-size: 0.9rem;
  }
  .speed-mode-picker-option.is-selected { border-color: var(--color-primary, #1a73e8); font-weight: 600; }
  .speed-mode-picker-factor { display: flex; align-items: center; gap: 0.4rem; margin-top: 0.5rem; font-size: 0.875rem; }
  .speed-mode-picker-factor input { width: 4.5rem; min-height: 32px; }
  .speed-mode-picker-note { margin: 0.4rem 0 0; font-size: 0.8rem; opacity: 0.85; }
</style>
