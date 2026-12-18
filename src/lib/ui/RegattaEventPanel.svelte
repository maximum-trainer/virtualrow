<!--
  RegattaEventPanel (#1431, RR-15b). A regatta event of up to 24 single
  sculls: crews enter (with an optional 2,000 m time for the seeding), the
  host draws the heats, each heat is an ordinary race with its lanes drawn,
  and the host advances the round once its races are over: the first three
  of each heat (two with three heats) go on, then semi-finals, then a
  six-lane final. Six crews or fewer race a straight final.
-->
<script lang="ts">
  import { MAX_EVENT_ENTRIES } from '../domain/regatta';
  import { RACE_DEFAULT_METRES } from '../domain/race';
  import { roundLabel } from '../adapters/regattaEventClient';
  import { parseSeedTime, type RegattaEventStore } from './regattaEventStore.svelte';
  import { shareLink } from './racePages';
  import SignInPrompt from './SignInPrompt.svelte';
  import { eventStatusLine } from './regattaEventStatus';
  import { formatRaceTime } from '../domain/race';

  interface Props {
    /** #1515 (UX-07) FR1 — the header's sign-in, from the page. */
    onSignIn?: (() => void) | undefined;
    store: RegattaEventStore;
    signedIn: boolean;
    eventId: string | null;
    route: { id: string; name: string; lengthM?: number } | null;
    defaultName: string;
    linkFor: (eventId: string) => string;
    onOpenRace: (raceId: string) => void;
    onCreated: (eventId: string) => void;
    onPickRoute: () => void;
    /** #1520 (UX-12) FR3 — "← Race" back to the race lobby. */
    raceHref?: string | undefined;
    /** #1526 (UX-18) FR5 — my 2,000 m personal best, seconds, from Progress; offered as the seeding time. */
    seedSuggestionSeconds?: number | null | undefined;
  }

  let { onSignIn, store, signedIn, eventId, route, defaultName, linkFor, onOpenRace, onCreated, onPickRoute, raceHref, seedSuggestionSeconds = null }: Props = $props();

  let distanceM = $state(RACE_DEFAULT_METRES);
  let name = $state('');
  let displayName = $state('');
  // #1526 (UX-18) FR5 — offered from the 2,000 m personal best, editable.
  // svelte-ignore state_referenced_locally
  let seedText = $state(seedSuggestionSeconds !== null ? formatRaceTime(seedSuggestionSeconds) : '');
  // #1526 FR2 — list it publicly; entries close at a time (local, from a datetime-local box).
  let listPublicly = $state(false);
  let closesText = $state('');
  const closesAtMs = $derived(closesText ? new Date(closesText).getTime() : null);
  const status = $derived(store.event ? eventStatusLine(store.event) : null);
  const closesLabel = (ms: number): string =>
    new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  let copied = $state(false);
  const seed = $derived(parseSeedTime(seedText));
  const routeMax = $derived(route?.lengthM !== undefined ? Math.floor(route.lengthM) : null);
  const tooLong = $derived(routeMax !== null && distanceM > routeMax);

  $effect(() => {
    if (eventId && store.event?.id !== eventId) void store.load(eventId);
  });

  const create = () => {
    if (!route) return;
    const length = routeMax !== null ? { routeLengthM: routeMax } : {};
    const named = name.trim() ? { name: name.trim() } : {};
    const listed = listPublicly ? { public: true } : {};
    const closes = closesAtMs !== null && Number.isFinite(closesAtMs) ? { entriesCloseAtMs: closesAtMs } : {};
    void store.create({ routeId: route.id, routeName: route.name, distanceM, ...length, ...named, ...listed, ...closes }).then((ev) => {
      if (ev) onCreated(ev.id);
    });
  };

  const enter = () => {
    if (seed === null) return;
    const given = displayName.trim() || defaultName;
    void store.enter({ displayName: given, ...(seed !== undefined ? { seedSeconds: seed } : {}) });
  };

  // #1521 (UX-13) FR6 — the share sheet where there is one, else copy; "Link copied" for 3 s.
  let copiedTimer: ReturnType<typeof setTimeout> | null = null;
  const copyLink = () => {
    const ev = store.event;
    if (!ev) return;
    const nav = typeof navigator === 'undefined' ? null : navigator;
    void shareLink(linkFor(ev.id), {
      share: nav && typeof nav.share === 'function' ? (data) => nav.share(data) : undefined,
      clipboard: nav?.clipboard,
    }).then((outcome) => {
      if (outcome !== 'copied') return;
      copied = true;
      if (copiedTimer) clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => (copied = false), 3000);
    });
  };

  const clock = (s: number): string => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
  const roundName = { heat: 'Heats', semi: 'Semi-finals', final: 'Final' } as const;
</script>

<main class="regatta-event page-card" data-testid="event-panel">
  {#if raceHref}<a href={raceHref} data-testid="back-to-race">← Race</a>{/if}
  <h1>Regatta event</h1>
  {#if !signedIn}
    <!-- #1515 (UX-07) FR1 -->
    <SignInPrompt
      title="Regatta events"
      lines={[
        'More than six crews race heats, then the fastest go through to a six-lane final.',
        'Sign in with intervals.icu to run or enter a regatta event.',
      ]}
      testid="event-sign-in"
      onSignIn={() => onSignIn?.()}
    />
  {:else if !store.event && !eventId}
    <form class="regatta-form" data-testid="event-create" onsubmit={(e) => (e.preventDefault(), create())}>
      <p class="regatta-note">Up to {MAX_EVENT_ENTRIES} crews. More than six race heats, then semi-finals with four heats, then a six-lane final.</p>
      <p>
        Course:
        {#if route}<strong data-testid="event-route">{route.name}</strong>{:else}<button type="button" class="regatta-link" onclick={onPickRoute}>pick a route first</button>{/if}
      </p>
      <label>Name (optional) <input type="text" maxlength="60" bind:value={name} placeholder="{distanceM} m single sculls" data-testid="event-name" /></label>
      <label>Distance (m) <input type="number" min="100" max={routeMax ?? 42195} step="100" bind:value={distanceM} data-testid="event-distance" /></label>
      {#if tooLong && routeMax !== null}<p class="regatta-note" role="alert">The route is only {routeMax.toLocaleString('en-GB')} m long.</p>{/if}
      <!-- #1526 (UX-18) FR2 — as a single race can be. -->
      <label><input type="checkbox" bind:checked={listPublicly} data-testid="event-public" /> List it publicly</label>
      <label>Entries close at (optional) <input type="datetime-local" bind:value={closesText} data-testid="event-closes" /></label>
      <button type="submit" class="btn btn-primary" disabled={!route || store.busy || tooLong} data-testid="event-create-submit">Create event</button>
    </form>
  {:else if store.event}
    {@const ev = store.event}
    <h2 class="page-card__title" data-testid="event-title">{ev.name} · {ev.distanceM.toLocaleString('en-GB')} m · {ev.routeName}</h2>
    <p>
      <button type="button" class="btn btn-secondary" onclick={copyLink} data-testid="event-copy-link">Share</button>
      {#if copied}<span role="status" data-testid="event-link-copied">Link copied</span>{/if}
    </p>

    {#if status}
      <!-- #1526 (UX-18) FR4 — where the event is, and what I do next. -->
      <p class="regatta-status" role="status" data-testid="event-status">
        {status.text}{#if status.raceId}{@const raceId = status.raceId}: <button type="button" class="regatta-link" onclick={() => onOpenRace(raceId)} data-testid="event-status-go">Go to this race</button>{/if}
      </p>
    {/if}
    {#if ev.round === 'entries' && ev.entriesCloseAtMs !== null}
      <p class="regatta-note" data-testid="event-closes-at">Entries close {closesLabel(ev.entriesCloseAtMs)}.</p>
    {/if}

    {#if ev.round === 'entries'}
      <p class="regatta-note" data-testid="event-count">{ev.entries.length} of {MAX_EVENT_ENTRIES} crews entered</p>
      <ol class="regatta-entries" data-testid="event-entries">
        {#each ev.entries as e (e.id)}
          <li data-testid="event-entry">{e.name}{e.id === ev.you ? ' (you)' : ''}{e.seedSeconds !== null ? ` · 2k ${clock(e.seedSeconds)}` : ''}</li>
        {/each}
      </ol>
      {#if !store.entered}
        <form class="regatta-form" data-testid="event-enter" onsubmit={(e) => (e.preventDefault(), enter())}>
          <label>Your name <input type="text" maxlength="40" bind:value={displayName} placeholder={defaultName} data-testid="event-display-name" /></label>
          <label>2,000 m time for the seeding (optional) <input type="text" inputmode="decimal" placeholder="7:30.0" bind:value={seedText} data-testid="event-seed" /></label>
          {#if seedSuggestionSeconds !== null}<p class="regatta-note" data-testid="event-seed-from-pb">From your 2,000 m personal best. Change it if you like.</p>{/if}
          {#if seed === null}<p class="regatta-note" role="alert" data-testid="event-seed-bad">Write it as minutes:seconds, such as 7:30.0.</p>{/if}
          <button type="submit" class="btn btn-primary" disabled={store.busy || seed === null || ev.entries.length >= MAX_EVENT_ENTRIES} data-testid="event-enter-submit">Enter</button>
        </form>
      {/if}
      {#if store.isHost}
        <button type="button" class="btn btn-primary" disabled={store.busy || ev.entries.length < 2} onclick={() => void store.draw()} data-testid="event-draw">
          {ev.entries.length > 6 ? 'Close entries and draw the heats' : 'Close entries and draw the final'}
        </button>
      {:else}
        <p class="regatta-note" data-testid="event-waiting">The host draws the heats when entries close.</p>
      {/if}
    {/if}

    {#each ev.rounds as round (round.kind)}
      <section class="regatta-round" data-testid="event-round" data-round={round.kind}>
        <h3>{roundName[round.kind]}</h3>
        {#each round.races as race (race.id)}
          <div class="regatta-race" data-testid="event-race" data-state={race.state}>
            <h4>
              {roundLabel(round.kind, race.index, round.races.length)}
              <span class="regatta-note">· {race.state === 'finished' ? 'finished' : race.state === 'abandoned' ? 'called off' : race.state === 'racing' ? 'racing' : 'not started'}</span>
              {#if race.state === 'open' || race.state === 'racing'}
                <button type="button" class="regatta-link" onclick={() => onOpenRace(race.id)} data-testid="event-race-open">
                  {race.crews.some((c) => c.id === ev.you) || store.isHost ? 'Go to this race' : 'Watch'}
                </button>
              {/if}
            </h4>
            <table class="regatta-table">
              <thead><tr><th>{race.state === 'finished' ? 'Place' : 'Lane'}</th><th>Crew</th><th>Time</th></tr></thead>
              <tbody>
                {#each race.crews as c (c.id)}
                  <tr data-testid="event-crew" class:regatta-you={c.id === ev.you}>
                    <td>{race.state === 'finished' ? (c.place ?? (c.status ?? '').toUpperCase()) : (c.lane ?? '')}</td>
                    <td>{c.name}</td>
                    <td>{c.finishSeconds !== null ? clock(c.finishSeconds) : ''}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/each}
      </section>
    {/each}

    {#if store.isHost && ev.round !== 'entries' && ev.round !== 'done'}
      <button type="button" class="btn btn-primary" disabled={store.busy || store.unfinished > 0} onclick={() => void store.advance()} data-testid="event-advance">
        {ev.round === 'final' ? 'Confirm the results' : 'Draw the next round'}
      </button>
      {#if store.unfinished > 0}<p class="regatta-note" data-testid="event-unfinished">{store.unfinished} {store.unfinished === 1 ? 'race' : 'races'} of this round still to finish.</p>{/if}
    {/if}
    {#if ev.round === 'done'}<p class="regatta-note" data-testid="event-done">The final is over: the event is complete.</p>{/if}
  {/if}
  {#if store.error}<p class="regatta-error" role="alert" data-testid="event-error">{store.error}</p>{/if}
</main>

<style>
  .regatta-event { max-width: 40rem; margin: 1rem auto; padding: 1.5rem 1rem; display: flex; flex-direction: column; gap: 0.75rem; }
  .regatta-form { display: flex; flex-direction: column; gap: 0.6rem; }
  .regatta-form input { margin-left: 0.4rem; min-height: 32px; }
  .regatta-note { opacity: 0.85; font-size: 0.9rem; margin: 0; }
  .regatta-error { color: #f87171; margin: 0; }
  .regatta-status { margin: 0; font-weight: 600; }
  .regatta-entries { margin: 0; padding-left: 1.4rem; }
  .regatta-round h3 { font-size: 1.05rem; margin: 0.6rem 0 0.3rem; }
  .regatta-race h4 { font-size: 0.95rem; margin: 0.4rem 0; display: flex; gap: 0.5rem; align-items: baseline; flex-wrap: wrap; }
  .regatta-table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  .regatta-table th, .regatta-table td { text-align: left; padding: 0.2rem 0.4rem; border-bottom: 1px solid var(--border-color, #2a2f36); }
  .regatta-you { font-weight: 600; }
  .regatta-link { background: none; border: none; color: var(--color-primary, #60a5fa); text-decoration: underline; cursor: pointer; padding: 0; }
</style>
