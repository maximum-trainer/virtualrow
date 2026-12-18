<!--
  MyRaces (#1432, RR-15c). The signed-in rower's past races, newest first:
  date, route, distance, format, place, raw and adjusted time, status. Each
  links to its results table (#1403). 50 a page, with "Show more".
-->
<script lang="ts">
  import SignInPrompt from './SignInPrompt.svelte';
  import { Effect, Either } from 'effect';
  import { averageSplitSeconds, toTenths } from '../domain/race';
  import type { MyRace, MyRacesClient } from '../adapters/myRacesClient';
  import { raceKindLabel } from '../adapters/raceApiClient';
  import { roundLabel, type MyEvent } from '../adapters/regattaEventClient';
  import { raceErrorMessage } from './raceStore.svelte';

  interface Props {
    /** #1515 (UX-07) FR1 — the header's sign-in, from the page. */
    onSignIn?: (() => void) | undefined;
    client: MyRacesClient | null;
    signedIn: boolean;
    onOpenRace: (raceId: string) => void;
    /** #1520 (UX-12) FR3 — "← Race" back to the race lobby. */
    raceHref?: string | undefined;
    /** #1526 (UX-18) FR3 — the regatta events I entered, and opening one. */
    myEvents?: readonly MyEvent[] | undefined;
    onOpenEvent?: ((eventId: string) => void) | undefined;
  }

  let { onSignIn, client, signedIn, onOpenRace, raceHref, myEvents = [], onOpenEvent }: Props = $props();
  const ROUND_NOW: Record<MyEvent['round'], string> = { entries: 'Entries open', heat: 'Heats', semi: 'Semi-finals', final: 'Final', done: 'Over' };
  const whereIAm = (e: MyEvent): string =>
    e.raceRound !== null && e.raceIndex !== null && e.round !== 'done'
      ? `${roundLabel(e.raceRound, e.raceIndex, e.raceRound === 'final' ? 1 : 2)}${e.lane !== null ? `, lane ${e.lane}` : ''}`
      : e.round === 'entries' ? 'Entered: waiting for the draw' : '–';

  let races = $state<MyRace[]>([]);
  let nextPage = $state<number | null>(null);
  let loaded = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);

  const load = (page: number) => {
    if (!client) return;
    busy = true;
    void Effect.runPromise(Effect.either(client.list(page))).then((out) => {
      busy = false;
      loaded = true;
      if (Either.isLeft(out)) {
        error = raceErrorMessage(out.left);
        return;
      }
      error = null;
      races = page === 1 ? [...out.right.races] : [...races, ...out.right.races];
      nextPage = out.right.nextPage;
    });
  };

  $effect(() => {
    if (signedIn && client && !loaded && !busy) load(1);
  });

  const formatTime = (s: number): string => {
    const t = toTenths(s);
    const m = Math.floor(t / 60);
    return `${m}:${(t - m * 60).toFixed(1).padStart(4, '0')}`;
  };
  const dateOf = (ms: number): string => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const outcome = (r: MyRace): string => {
    if (r.state === 'abandoned') return 'Called off';
    if (r.status === 'finished' && r.place !== null) return `${r.place} of ${r.crews}`;
    return r.status ? r.status.toUpperCase() : '–';
  };
</script>

<main class="my-races page-card" data-testid="my-races">
  {#if raceHref}<a href={raceHref} data-testid="back-to-race">← Race</a>{/if}
  <h1>My races</h1>
  {#if !client}
    <p class="my-races-note" data-testid="my-races-unavailable">Racing needs the VirtualRow server, which this build does not have.</p>
  {:else if !signedIn}
    <!-- #1515 (UX-07) FR1 -->
    <SignInPrompt
      title="Your races"
      lines={['Every race you row is listed here once it is over: place, time and the full results.', 'Sign in with intervals.icu to see your races.']}
      testid="my-races-sign-in"
      onSignIn={() => onSignIn?.()}
    />
  {:else if loaded && races.length === 0 && !error}
    <p class="my-races-note" data-testid="my-races-empty">No races yet. Races you row appear here once they are over.</p>
  {:else if races.length > 0}
    <table class="my-races-table">
      <thead>
        <tr><th>Date</th><th>Race</th><th>Place</th><th>Time</th><th>Avg /500m</th><th>Adjusted</th></tr>
      </thead>
      <tbody>
        {#each races as r (r.id)}
          <tr data-testid="my-race" data-status={r.status ?? r.state}>
            <td>{dateOf(r.atMs)}</td>
            <td>
              <button type="button" class="my-races-link" onclick={() => onOpenRace(r.id)} data-testid="my-race-open">
                {raceKindLabel(r.kind)} · {r.distanceM.toLocaleString('en-GB')} m · {r.routeName}
              </button>
            </td>
            <td data-testid="my-race-place">{outcome(r)}{r.underReview ? ' (unverified)' : ''}</td>
            <td>{r.finishSeconds !== null ? formatTime(r.finishSeconds) : '–'}</td>
            <!-- #1525 (UX-17) FR4 — the average split, from the time and the distance. -->
            <td data-testid="my-race-split">{r.finishSeconds !== null ? formatTime(averageSplitSeconds(r.finishSeconds, r.distanceM) ?? 0) : '–'}</td>
            <td>{r.handicaps && r.adjustedSeconds !== null ? formatTime(r.adjustedSeconds) : '–'}</td>
          </tr>
        {/each}
      </tbody>
    </table>
    {#if nextPage !== null}
      <button type="button" class="btn btn-secondary" onclick={() => load(nextPage ?? 1)} disabled={busy} data-testid="my-races-more">Show more</button>
    {/if}
  {/if}
  {#if signedIn && myEvents.length > 0}
    <!-- #1526 (UX-18) FR3 — regatta events I entered, with my round and lane once drawn. -->
    <section aria-labelledby="my-events-title" data-testid="my-events">
      <h2 id="my-events-title" class="page-card__title">Regatta events</h2>
      <table class="my-races-table">
        <thead><tr><th>Event</th><th>Now</th><th>You</th></tr></thead>
        <tbody>
          {#each myEvents as e (e.id)}
            <tr data-testid="my-event">
              <td>
                <button type="button" class="my-races-link" onclick={() => onOpenEvent?.(e.id)} data-testid="my-event-open">
                  {e.name} · {e.distanceM.toLocaleString('en-GB')} m · {e.routeName}
                </button>
              </td>
              <td>{ROUND_NOW[e.round]}</td>
              <td data-testid="my-event-where">{whereIAm(e)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </section>
  {/if}
  {#if error}<p class="my-races-error" role="alert" data-testid="my-races-error">{error}</p>{/if}
</main>

<style>
  .my-races { max-width: 48rem; margin: 1rem auto; padding: 1.5rem 1rem; display: flex; flex-direction: column; gap: 0.75rem; }
  .my-races-note { opacity: 0.85; font-size: 0.9rem; margin: 0; }
  .my-races-error { color: #f87171; margin: 0; }
  .my-races-table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  .my-races-table th, .my-races-table td { text-align: left; padding: 0.3rem 0.4rem; border-bottom: 1px solid var(--border-color, #2a2f36); }
  .my-races-link { background: none; border: none; color: var(--color-primary, #60a5fa); text-decoration: underline; cursor: pointer; padding: 0; text-align: left; }
</style>
