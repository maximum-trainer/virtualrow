<!--
  RaceHud (#1143, RV-24) — the race on the row screen: the start call
  ("Attention…", then "Go!" on server time), false-start warnings, the live
  order with gaps in seconds and metres (FR2), and the result, handicapped
  when the race has handicaps on (FR4). Reads the RaceStore; draws nothing
  outside a race.
-->
<script lang="ts">
  import { toTenths } from '../domain/race';
  import { handicapLabel } from '../domain/mastersHandicap';
  import type { RaceStore } from './raceStore.svelte';

  interface Props {
    store: RaceStore;
    /** #1403 (RR-06) FR3 — open the results table (once my crew is done). */
    onResults?: (() => void) | undefined;
  }

  let { store, onResults }: Props = $props();

  const formatTime = (s: number): string => {
    const t = toTenths(s);
    const m = Math.floor(t / 60);
    const rest = (t - m * 60).toFixed(1).padStart(4, '0');
    return `${m}:${rest}`;
  };

  const rows = $derived.by(() => {
    const live = store.live;
    if (!live) return [];
    return live.standings.map((st) => {
      const crew = live.crews.find((c) => c.id === st.id);
      // #1409 (RR-12) FR4 — the crew's race colour, the same as its hull.
      return { ...st, crew, mine: st.id === store.race?.you, colour: store.colourOf(st.id) };
    });
  });
  const goShownUntil = $derived((store.myGoAtMs ?? 0) + 1500);
</script>

{#if store.race && store.live}
  {#if store.reconnecting}
    <p class="race-notice race-notice--link" role="status" data-testid="race-reconnecting">Reconnecting… your strokes still count once the race hears you again.</p>
  {/if}
  {#if store.mine?.excluded}
    <p class="race-call race-call--out" role="alert" data-testid="race-excluded">Excluded: two false starts</p>
  {:else if store.phase === 'waiting' && store.myGoAtMs !== null}
    <p class="race-call" role="status" data-testid="race-call">Go to the start · {store.countdownSeconds}</p>
  {:else if store.phase === 'attention'}
    <p class="race-call race-call--attention" role="status" data-testid="race-call">Attention…</p>
  {:else if store.phase === 'go' && store.serverNowMs < goShownUntil}
    <p class="race-call race-call--go" role="status" data-testid="race-call">Go!</p>
  {/if}

  {#if store.live.abandoned}
    <p class="race-notice" role="alert" data-testid="race-abandoned">The host called the race off.</p>
  {:else if store.notice?.kind === 'out'}
    <p class="race-notice" role="alert" data-testid="race-out">
      {store.notice.outcome === 'dns' ? 'Did not start: no reading reached the race in time.' : 'Did not finish: no progress for 60 s.'}
    </p>
  {/if}

  {#if store.notice?.kind === 'false-start' && !store.live.finished}
    <p class="race-notice" role="alert" data-testid="race-false-start">
      {store.notice.mine ? 'False start: you moved before Go.' : `False start: ${store.notice.name}.`}
      {store.notice.excluded ? 'Excluded.' : 'The start is called again.'}
    </p>
  {/if}

  <aside class="race-standings" data-testid="race-standings" aria-label="Race standings">
    <h2>{store.live.abandoned ? 'Abandoned' : store.live.finished ? 'Result' : 'Race'}</h2>
    <ol>
      {#each rows as row (row.id)}
        <li class:race-standings-mine={row.mine} data-testid="race-standing">
          <span class="race-standings-pos">{row.position ?? '–'}</span>
          <span class="race-standings-name"
            >{#if row.colour}<span class="race-swatch" style="background: {row.colour};" data-testid="race-swatch" data-colour={row.colour} aria-hidden="true"></span>{/if}{row.crew?.name ?? row.id}{row.crew?.lane ? ` · L${row.crew.lane}` : ''}</span>
          <span class="race-standings-gap">
            {#if row.crew?.excluded}
              excl.
            {:else if row.crew?.outcome === 'dnf'}
              <span data-testid="race-dnf">DNF</span>
            {:else if row.crew?.outcome === 'dns'}
              <span data-testid="race-dns">DNS</span>
            {:else if row.crew?.finishSeconds != null}
              {#if store.race.handicaps && row.crew.adjustedSeconds != null}
                <span data-testid="race-adjusted">{formatTime(row.crew.adjustedSeconds)}</span>
                <span class="race-standings-raw" data-testid="race-raw">({formatTime(row.crew.finishSeconds)} raw)</span>
              {:else}
                {formatTime(row.crew.finishSeconds)}
              {/if}
              {#if row.crew.underReview}<span class="race-standings-raw" data-testid="race-unverified" title="Faster than the world record pace on average: under review">unverified</span>{/if}
            {:else if row.position === 1}
              {Math.round(row.crew?.metres ?? 0)} m
            {:else if store.race.kind === 'head'}
              <!-- #1405 (RR-08) FR3 — head-race gaps are on time, at the mark they were taken. -->
              <span data-testid="race-gap-time">+{row.gapSeconds != null ? toTenths(row.gapSeconds).toFixed(1) : '–'} s on time{row.gapAtM ? ` at ${row.gapAtM.toLocaleString('en-GB')} m` : ''}</span>
            {:else}
              +{row.gapSeconds != null ? toTenths(row.gapSeconds).toFixed(1) : '–'} s · {Math.round(row.gapMetres)} m
            {/if}
          </span>
        </li>
      {/each}
    </ol>
    {#if onResults && store.myCrewDone}
      <button type="button" class="race-standings-results" onclick={onResults} data-testid="race-results-open">Results</button>
    {/if}
    {#if store.live.finished && store.race.handicaps}
      <p class="race-standings-note" data-testid="race-handicap-note">Handicapped: {handicapLabel(store.race.distanceM)}</p>
    {/if}
  </aside>
{/if}

<style>
  .race-call {
    position: absolute;
    top: 30%;
    left: 50%;
    transform: translateX(-50%);
    z-index: 45;
    margin: 0;
    padding: 10px 24px;
    border-radius: 12px;
    background: rgba(15, 23, 42, 0.75);
    color: #fff;
    font-size: 28px;
    font-weight: 700;
    pointer-events: none;
  }
  .race-call--attention { color: #fde68a; }
  .race-call--go { color: #86efac; font-size: 40px; }
  .race-call--out { color: #fca5a5; }
  .race-notice {
    position: absolute;
    top: 4.5rem;
    left: 50%;
    transform: translateX(-50%);
    z-index: 45;
    margin: 0;
    padding: 6px 14px;
    border-radius: 999px;
    background: rgba(127, 29, 29, 0.85);
    color: #fff;
    font-size: 14px;
  }
  .race-standings {
    position: absolute;
    top: 56px;
    left: 16px;
    z-index: 24;
    min-width: 12rem;
    max-width: min(18rem, 45%);
    padding: 6px 10px;
    border-radius: 8px;
    background: rgba(15, 23, 42, 0.72);
    color: #fff;
    font-size: 13px;
  }
  .race-standings h2 { margin: 0 0 4px; font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; opacity: 0.8; }
  .race-standings ol { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 2px; }
  .race-standings li { display: grid; grid-template-columns: 1.4em 1fr auto; gap: 6px; }
  .race-standings-mine { color: #fde68a; font-weight: 600; }
  .race-swatch { display: inline-block; width: 0.8em; height: 0.8em; margin-right: 4px; border-radius: 2px; border: 1px solid rgba(255, 255, 255, 0.6); vertical-align: -0.05em; }
  .race-standings-gap { font-variant-numeric: tabular-nums; }
  .race-standings-raw { margin-left: 4px; opacity: 0.7; font-size: 11px; }
  .race-standings-note { margin: 4px 0 0; font-size: 11px; opacity: 0.8; }
  .race-standings-results { margin-top: 6px; min-height: 32px; padding: 4px 12px; border-radius: 6px; border: 1px solid rgba(255, 255, 255, 0.4); background: rgba(255, 255, 255, 0.12); color: #fff; cursor: pointer; }
</style>
