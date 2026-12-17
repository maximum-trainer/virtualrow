<!--
  RaceSummaryBlock (#1514, UX-06 FR3). The top of a race row's summary: the
  race's format and distance, my place of N, race time, gap to the winner, and
  "Full results" to the results table. Reuses the host summary's own stat
  tiles and buttons (`variant`), so it adds no style of its own.
-->
<script lang="ts">
  import { raceSummaryLines, type RaceRowRecord } from './raceRowSummary';

  interface Props {
    race: RaceRowRecord;
    /** Open the race's results table. Left out, no button. */
    onFullResults?: ((raceId: string) => void) | undefined;
    /** Which summary hosts it: the signed-in one or the guest one. */
    variant?: 'session' | 'guest';
  }

  let { race, onFullResults, variant = 'session' }: Props = $props();
  const lines = $derived(raceSummaryLines(race));
  const stat = $derived(variant === 'guest' ? 'guest-stat' : 'session-stat');
  const button = $derived(variant === 'guest' ? 'btn btn-guest-exit' : 'btn btn-session-download');
</script>

<section data-testid="session-summary-race" aria-label="Race">
  <p class="{variant}-summary-route">{lines.format} · {lines.distance}</p>
  <div class="{variant}-summary-stats">
    {#if lines.place}
      <div class={stat} data-testid="session-summary-race-place">
        <span class="{stat}-label">Place</span>
        <span class="{stat}-value">{lines.place}</span>
      </div>
    {/if}
    <div class={stat} data-testid="session-summary-race-time">
      <span class="{stat}-label">Race time</span>
      <span class="{stat}-value">{lines.time}</span>
    </div>
    {#if lines.gap}
      <div class={stat} data-testid="session-summary-race-gap">
        <span class="{stat}-label">Gap to winner</span>
        <span class="{stat}-value">{lines.gap}</span>
      </div>
    {/if}
  </div>
  {#if onFullResults}
    <button class={button} type="button" data-testid="session-summary-full-results" onclick={() => onFullResults?.(race.raceId)}>
      Full results
    </button>
  {/if}
</section>
