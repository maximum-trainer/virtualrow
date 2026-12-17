<!--
  RaceResults (#1403, RR-06). The results of a finished or abandoned race
  (FR2), the live order for a spectator or a crew that is done (FR5), and
  "Row it again" (FR6): a new race with the same settings, announced in the
  old room so the other crews can follow its link.
-->
<script lang="ts">
  import { toTenths } from '../domain/race';
  import { handicapLabel } from '../domain/mastersHandicap';
  import { raceResultRows, type ResultStatus } from './raceResults';
  import { crewLabel, showBoatColumn } from './racePages';
  import type { RaceStore } from './raceStore.svelte';

  interface Props {
    store: RaceStore;
    /** Open a race by id (the new one, or the one another crew announced). */
    onOpen: (raceId: string) => void;
    /** #1514 (UX-06) FR4 — back to my row's summary, when that row was rowed on this device. */
    onMyRow?: (() => void) | null | undefined;
  }

  let { store, onOpen, onMyRow = null }: Props = $props();

  const formatTime = (s: number): string => {
    const t = toTenths(s);
    const m = Math.floor(t / 60);
    return `${m}:${(t - m * 60).toFixed(1).padStart(4, '0')}`;
  };
  const STATUS_LABEL: Record<ResultStatus, string> = { finished: 'Finished', racing: 'Racing', dnf: 'DNF', dns: 'DNS', excluded: 'Excluded' };

  const race = $derived(store.race);
  const rows = $derived(race ? raceResultRows(race, store.live) : []);
  // #1521 (UX-13) FR4 — the Boat column only when some crew has a boat class.
  const boatColumn = $derived(showBoatColumn(rows));
  const over = $derived(store.state === 'finished' || store.state === 'abandoned');
  let again = $state(false);

  const rowAgain = async () => {
    again = true;
    const next = await store.again();
    again = false;
    if (next) onOpen(next.id);
  };
</script>

{#if race}
  <section class="race-results page-card" data-testid="race-results">
    <h2 class="page-card__title">{over ? 'Results' : 'Live order'}</h2>
    <!-- #1516 (UX-08) FR3 — a race against bots on this device: practice, kept nowhere. -->
    {#if store.simulated}<p class="race-results-note" data-testid="race-results-practice">Practice race</p>{/if}
    {#if store.state === 'abandoned'}<p class="race-results-note">The host called this race off: the order is where crews stopped.</p>{/if}
    <table>
      <thead>
        <tr>
          <th scope="col">Place</th>
          <th scope="col">Crew</th>
          <th scope="col">{race.kind === 'regatta' ? 'Lane' : 'Start'}</th>
          {#if boatColumn}<th scope="col">Boat</th>{/if}
          <th scope="col">Time</th>
          {#if race.handicaps}<th scope="col">Allowance</th><th scope="col">Adjusted</th>{/if}
          <th scope="col">Gap</th>
          <th scope="col">Status</th>
        </tr>
      </thead>
      <tbody>
        {#each rows as row (row.id)}
          <tr class:race-results-mine={row.mine} data-testid="race-result">
            <td>{row.place ?? '–'}</td>
            <td>{#if store.colourOf(row.id)}<span class="race-swatch" style="background: {store.colourOf(row.id)};" data-testid="race-swatch" data-colour={store.colourOf(row.id)} aria-hidden="true"></span>{/if}{crewLabel(row.name, row.mine)}</td>
            <td>{row.lane ?? row.startPosition ?? '–'}</td>
            {#if boatColumn}<td>{row.boat ?? '–'}</td>{/if}
            <td>
              {#if row.rawSeconds !== null}{formatTime(row.rawSeconds)}{:else if row.status === 'racing'}{Math.round(row.metres)} m{:else}–{/if}
              {#if row.unverified}<span class="race-results-flag" title="Faster than the world record pace on average: under review">unverified</span>{/if}
            </td>
            {#if race.handicaps}<td data-testid="race-result-allowance">{row.allowanceSeconds !== null ? `${row.allowanceSeconds.toFixed(1)} s` : '–'}</td><td>{row.adjustedSeconds !== null ? formatTime(row.adjustedSeconds) : '–'}</td>{/if}
            <td>{row.gapSeconds !== null && row.gapSeconds > 0 ? `+${toTenths(row.gapSeconds).toFixed(1)} s` : ''}</td>
            <td>{STATUS_LABEL[row.status]}</td>
          </tr>
        {/each}
      </tbody>
    </table>
    {#if race.handicaps && over}<p class="race-results-note">Handicapped: {handicapLabel(race.distanceM)}</p>{/if}
    {#if onMyRow}
      <p class="race-results-actions">
        <button type="button" class="btn-secondary" onclick={() => onMyRow?.()} data-testid="race-my-row">My row</button>
      </p>
    {/if}
    {#if over}
      <p class="race-results-actions">
        {#if store.nextRaceId}
          <button type="button" class="btn btn-primary" onclick={() => store.nextRaceId && onOpen(store.nextRaceId)} data-testid="race-next">Join the next race</button>
        {:else if store.available}
          <button type="button" class="btn btn-primary" disabled={again || store.busy} onclick={() => void rowAgain()} data-testid="race-again">Row it again</button>
        {/if}
      </p>
    {/if}
  </section>
{/if}

<style>
  .race-swatch { display: inline-block; width: 0.8em; height: 0.8em; margin-right: 0.4rem; border-radius: 2px; border: 1px solid rgba(0, 0, 0, 0.3); vertical-align: -0.05em; }
  .race-results { display: flex; flex-direction: column; gap: 0.5rem; }
  .race-results table { width: 100%; border-collapse: collapse; font-size: 0.9rem; font-variant-numeric: tabular-nums; }
  .race-results th, .race-results td { text-align: left; padding: 0.3rem 0.4rem; border-bottom: 1px solid var(--border-color, #2a2f36); }
  .race-results th { font-weight: 600; opacity: 0.8; font-size: 0.8rem; }
  .race-results-mine { font-weight: 700; background: rgba(245, 158, 11, 0.18); }
  .race-results-flag { margin-left: 0.3rem; font-size: 0.75rem; opacity: 0.7; }
  .race-results-note { margin: 0; font-size: 0.85rem; opacity: 0.85; }
  .race-results-actions { margin: 0.4rem 0 0; }
</style>
