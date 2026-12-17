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
    /** #1513 UX-05 FR5 — end the row (saved as any row) and show the results. */
    onEndAndResults?: (() => void) | undefined;
    /** #1513 FR5 — true once the after-finish panel has replaced the finish banner. */
    afterFinishShown?: boolean;
    now?: () => number;
  }

  let { store, onResults, onEndAndResults, afterFinishShown = $bindable(false), now = () => Date.now() }: Props = $props();

  // #1513 FR5 — the finish banner stays 6 s, then the panel offers the way out.
  const AFTER_FINISH_MS = 6000;
  let doneAtMs = $state<number | null>(null);
  let clockMs = $state(0);
  let keptPaddling = $state(false);
  $effect(() => {
    if (!store.myCrewDone) {
      doneAtMs = null;
      keptPaddling = false;
    } else if (doneAtMs === null) {
      doneAtMs = now();
      clockMs = doneAtMs;
    }
  });
  $effect(() => {
    if (doneAtMs === null || keptPaddling || !onEndAndResults) return;
    const timer = setInterval(() => (clockMs = now()), 500);
    return () => clearInterval(timer);
  });
  const showAfterFinish = $derived(
    onEndAndResults !== undefined && doneAtMs !== null && !keptPaddling && clockMs - doneAtMs >= AFTER_FINISH_MS,
  );
  $effect(() => {
    afterFinishShown = showAfterFinish;
  });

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
  {:else if store.phase === 'waiting' && store.started}
    <p class="race-call" role="status" data-testid="race-call">Go to the start · {store.countdownSeconds}</p>
  {:else if store.phase === 'attention'}
    <p class="race-call race-call--attention" role="status" data-testid="race-call">Attention…</p>
  {:else if store.phase === 'go' && store.serverNowMs < goShownUntil}
    <p class="race-call race-call--go" role="status" data-testid="race-call">Go!</p>
  {/if}
  {#if !store.mine?.excluded && (store.phase === 'attention' || (store.phase === 'go' && store.serverNowMs < goShownUntil))}
    <!-- #1411 (RR-14) FR4 — the start lights: red at "Attention", green at "Go". -->
    <div class="race-light" data-testid="race-light" data-light={store.phase === 'go' ? 'green' : 'red'} aria-hidden="true">
      <span class="race-light-lamp race-light-lamp--red" class:race-light-lamp--on={store.phase === 'attention'}></span>
      <span class="race-light-lamp race-light-lamp--green" class:race-light-lamp--on={store.phase === 'go'}></span>
    </div>
  {/if}

  {#if store.state === 'open' && store.entered}
    <!-- #1411 FR1, FR2 — on the water before the start: who is ready, and the host's Start. -->
    <div class="race-start-panel" data-testid="race-start-panel">
      <p class="race-start-count" data-testid="race-ready-count">
        {store.readyCrews.length} of {store.crews.length} crews ready{store.mine?.ready ? ' · you are ready' : ' · getting you ready…'}
      </p>
      {#if store.isHost}
        <button type="button" class="race-start-button" disabled={!store.canStart} onclick={() => store.start()} data-testid="race-hud-start">Start the race</button>
        {#if store.notReadyCrews.length > 0}
          <p class="race-start-note" data-testid="race-hud-not-ready">Not ready: {store.notReadyCrews.map((c) => c.name).join(', ')}</p>
        {/if}
      {:else}
        <p class="race-start-note">Waiting for the host to start the race.</p>
      {/if}
    </div>
  {/if}
  {#if store.isHost && store.started && store.goAtMs === null && !store.live.finished && !store.live.abandoned}
    <!-- #1411 FR7 — called back before "Go", no penalty. -->
    <div class="race-start-panel">
      <button type="button" class="race-start-button" onclick={() => store.recall()} data-testid="race-hud-recall">Call the crews back</button>
    </div>
  {/if}

  {#if store.live.abandoned}
    <p class="race-notice" role="alert" data-testid="race-abandoned">The host called the race off.</p>
  {:else if store.notice?.kind === 'out'}
    <p class="race-notice" role="alert" data-testid="race-out">
      {store.notice.notReady
        ? 'Did not start: your crew was not ready when the host started.'
        : store.notice.outcome === 'dns'
          ? 'Did not start: no reading reached the race in time.'
          : 'Did not finish: no progress for 60 s.'}
    </p>
  {:else if store.notice?.kind === 'recalled' && !store.started}
    <p class="race-notice race-notice--link" role="status" data-testid="race-recalled">The host called the crews back. Wait for the start.</p>
  {:else if store.notice?.kind === 'host-changed'}
    <p class="race-notice race-notice--link" role="status" data-testid="race-host-changed">
      {store.notice.mine ? 'The host left: you host this race now.' : `The host left: ${store.notice.name} hosts this race now.`}
    </p>
  {/if}

  {#if store.notice?.kind === 'false-start' && !store.live.finished}
    <p class="race-notice" role="alert" data-testid="race-false-start">
      {store.notice.mine ? 'False start: you moved before Go.' : `False start: ${store.notice.name}.`}
      {store.notice.excluded ? 'Excluded.' : 'The start is called again.'}
    </p>
  {/if}

  <aside class="race-standings" data-testid="race-standings" aria-label="Race standings">
    <h2>{store.live.abandoned ? 'Abandoned' : store.live.finished ? 'Result' : 'Race'}{#if store.adjustedOrder && !store.live.finished && !store.live.abandoned}<span class="race-standings-adjusted" data-testid="race-adjusted"> · adjusted</span>{/if}</h2>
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
            {:else if store.race.kind !== 'regatta'}
              <!-- #1405 (RR-08) FR3 — head-race gaps are on time, at the mark they were taken. -->
              <span data-testid="race-gap-time">+{row.gapSeconds != null ? toTenths(row.gapSeconds).toFixed(1) : '–'} s on time{row.gapAtM ? ` at ${row.gapAtM.toLocaleString('en-GB')} m` : ''}</span>
            {:else if store.adjustedOrder}
              <!-- #1413 (RR-16) FR2 — the adjusted gap; the raw gap on the water in smaller type. -->
              +{row.gapSeconds != null ? toTenths(row.gapSeconds).toFixed(1) : '–'} s
              <span class="race-standings-raw" data-testid="race-raw-gap">{row.gapMetres < 0 ? `${Math.round(-row.gapMetres)} m ahead` : `${Math.round(row.gapMetres)} m`} raw</span>
            {:else}
              +{row.gapSeconds != null ? toTenths(row.gapSeconds).toFixed(1) : '–'} s · {Math.round(row.gapMetres)} m
            {/if}
          </span>
        </li>
      {/each}
    </ol>
    {#if showAfterFinish && onEndAndResults}
      <div class="race-after-finish" data-testid="race-after-finish" role="status">
        <p>Race over. Paddle on to cool down, or finish here.</p>
        <button type="button" class="race-standings-results" onclick={onEndAndResults}>End row and see results</button>
        <button type="button" class="race-standings-results" onclick={() => (keptPaddling = true)}>Keep paddling</button>
      </div>
    {:else if onResults && store.myCrewDone}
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
  .race-light {
    position: absolute;
    top: calc(30% - 76px);
    left: 50%;
    transform: translateX(-50%);
    z-index: 45;
    display: flex;
    gap: 10px;
    padding: 8px 12px;
    border-radius: 12px;
    background: rgba(15, 23, 42, 0.85);
    pointer-events: none;
  }
  .race-light-lamp { width: 28px; height: 28px; border-radius: 50%; background: #334155; }
  .race-light-lamp--red.race-light-lamp--on { background: #ef4444; box-shadow: 0 0 14px #ef4444; }
  .race-light-lamp--green.race-light-lamp--on { background: #22c55e; box-shadow: 0 0 14px #22c55e; }
  .race-start-panel {
    position: absolute;
    top: 7rem;
    left: 50%;
    transform: translateX(-50%);
    z-index: 45;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 8px 14px;
    border-radius: 10px;
    background: rgba(15, 23, 42, 0.8);
    color: #fff;
    font-size: 14px;
    pointer-events: auto;
  }
  .race-start-count, .race-start-note { margin: 0; }
  .race-start-note { font-size: 12px; opacity: 0.85; }
  .race-start-button { min-height: 36px; padding: 4px 16px; border-radius: 6px; border: 1px solid rgba(255, 255, 255, 0.5); background: #2563eb; color: #fff; font-weight: 600; cursor: pointer; }
  .race-start-button:disabled { opacity: 0.5; cursor: not-allowed; }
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
  .race-swatch { display: inline-block; width: 0.8em; height: 0.8em; margin-right: 4px; border-radius: 2px; border: 1px solid rgba(255, 255, 255, 0.25); vertical-align: -0.05em; } /* #1460: a 0.6 white border made the charcoal lane read white */
  .race-standings-gap { font-variant-numeric: tabular-nums; }
  .race-standings-raw { margin-left: 4px; opacity: 0.7; font-size: 11px; }
  .race-standings-adjusted { text-transform: none; letter-spacing: 0; font-weight: 400; }
  .race-standings-note { margin: 4px 0 0; font-size: 11px; opacity: 0.8; }
  .race-standings-results { margin-top: 6px; min-height: 32px; padding: 4px 12px; border-radius: 6px; border: 1px solid rgba(255, 255, 255, 0.4); background: rgba(255, 255, 255, 0.12); color: #fff; cursor: pointer; }
  /* #1513 FR5 — layout only; the buttons are the standings box's own. */
  .race-after-finish { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .race-after-finish p { margin: 6px 0 0; width: 100%; }
</style>
