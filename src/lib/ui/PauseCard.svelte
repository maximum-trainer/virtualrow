<!--
  The pause card (#1608). Pausing opens it over the stage: the row so far,
  then Resume (focused), Settings, Restart row and End workout (FR1).
  Restart asks first (FR2). Resume is the default: Enter or Space on the
  focused Resume, Escape, or a tap outside the card (FR3). Focus stays in
  the card while it is open (AC3).
-->
<script lang="ts">
  import type { RowSoFar } from '../domain/rowSoFar';
  import { formatSplitTenths, formatTime } from '../utils/formatters';

  interface Props {
    summary: RowSoFar;
    onResume: () => void;
    onRestart: () => void;
    onEnd: () => void;
    /** Opens the gear panel; omitted, no Settings button. */
    onSettings?: (() => void) | null;
  }

  let { summary, onResume, onRestart, onEnd, onSettings = null }: Props = $props();

  let cardEl = $state<HTMLDivElement | null>(null);
  let resumeEl = $state<HTMLButtonElement | null>(null);
  let cancelEl = $state<HTMLButtonElement | null>(null);
  let confirmingRestart = $state(false);

  $effect(() => {
    // The safe choice takes focus when the question opens; Resume when it closes.
    if (confirmingRestart) cancelEl?.focus();
    else resumeEl?.focus();
  });

  const figures = $derived(
    [
      { label: 'Distance', value: `${Math.round(summary.distanceM)} m` },
      { label: 'Time', value: formatTime(summary.durationS * 1000) },
      summary.averagePace !== null ? { label: 'Avg split', value: formatSplitTenths(summary.averagePace) } : null,
      summary.averagePower !== null ? { label: 'Avg watts', value: `${summary.averagePower}` } : null,
      summary.averageSpm !== null ? { label: 'Avg rate', value: `${summary.averageSpm}` } : null,
      summary.strokes !== null ? { label: 'Strokes', value: `${summary.strokes}` } : null,
      summary.averageHr !== null ? { label: 'Avg heart rate', value: `${summary.averageHr}` } : null,
    ].flatMap((f) => (f ? [f] : [])),
  );

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (confirmingRestart) confirmingRestart = false;
      else onResume();
      return;
    }
    if (event.key === 'Tab' && cardEl) {
      // Keep focus inside the card (AC3).
      const focusable = Array.from(cardEl.querySelectorAll<HTMLElement>('button:not([disabled])'));
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !cardEl.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !cardEl.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  function onBackdrop(event: MouseEvent): void {
    // A tap outside the card resumes (FR3); one inside does not.
    if (event.target === event.currentTarget) onResume();
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="pause-card-backdrop" data-testid="pause-card-backdrop" onclick={onBackdrop}>
  <div
    class="pause-card"
    role="dialog"
    aria-modal="true"
    aria-labelledby="pause-card-title"
    data-testid="pause-card"
    tabindex="-1"
    bind:this={cardEl}
    onkeydown={onKeydown}
  >
    <h2 id="pause-card-title" class="pause-card-title">Paused</h2>
    <dl class="pause-card-figures" data-testid="pause-card-figures">
      {#each figures as figure (figure.label)}
        <div class="pause-card-figure">
          <dt>{figure.label}</dt>
          <dd>{figure.value}</dd>
        </div>
      {/each}
    </dl>

    {#if confirmingRestart}
      <div class="pause-card-confirm" role="group" aria-label="Restart the row?" data-testid="pause-card-restart-confirm">
        <p>Restart the row? Its clock goes back to zero.</p>
        <div class="pause-card-actions">
          <button
            type="button"
            class="btn btn-activity-control btn-activity-control--danger"
            data-testid="pause-card-restart-yes"
            onclick={() => {
              confirmingRestart = false;
              onRestart();
            }}>Restart</button>
          <button type="button" class="btn btn-activity-control" bind:this={cancelEl} onclick={() => (confirmingRestart = false)}>Cancel</button>
        </div>
      </div>
    {:else}
      <div class="pause-card-actions">
        <button type="button" class="btn btn-primary pause-card-resume" data-testid="pause-card-resume" bind:this={resumeEl} onclick={onResume}>▶ Resume</button>
        {#if onSettings}
          <button type="button" class="btn btn-activity-control" data-testid="pause-card-settings" onclick={onSettings}>Settings</button>
        {/if}
        <button type="button" class="btn btn-activity-control" data-testid="pause-card-restart" onclick={() => (confirmingRestart = true)}>↺ Restart row</button>
        <button type="button" class="btn btn-activity-control btn-activity-control--danger" data-testid="pause-card-end" onclick={onEnd}>⏹ End workout</button>
      </div>
    {/if}
  </div>
</div>

<style>
  .pause-card-backdrop {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(4, 8, 12, 0.45);
    pointer-events: auto;
    z-index: 70;
  }
  .pause-card {
    width: min(420px, calc(100% - 32px));
    max-height: calc(100% - 32px);
    overflow-y: auto;
    box-sizing: border-box;
    padding: 16px 18px;
    border-radius: 12px;
    color: #e6f1f8;
    background: rgba(10, 16, 22, 0.94);
    border: 1px solid rgba(255, 255, 255, 0.18);
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.45);
  }
  .pause-card:focus {
    outline: none;
  }
  .pause-card-title {
    margin: 0 0 10px;
    font-size: 1.25rem;
  }
  .pause-card-figures {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
    gap: 8px 12px;
    margin: 0 0 14px;
  }
  .pause-card-figure {
    margin: 0;
  }
  .pause-card-figure dt {
    font-size: 12px;
    opacity: 0.75;
  }
  .pause-card-figure dd {
    margin: 0;
    font-size: 1.125rem;
    font-variant-numeric: tabular-nums;
  }
  .pause-card-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .pause-card-resume {
    flex: 1 1 100%;
    min-height: 48px;
    font-size: 1rem;
  }
  .pause-card-confirm p {
    margin: 0 0 8px;
  }
</style>
