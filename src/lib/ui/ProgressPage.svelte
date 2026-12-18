<!--
  #1144 — the Progress page (Dan 12-12: a new page, linked from the nav and
  Profile). PBs by standard piece (FR1), the training calendar with weekly
  totals read from intervals.icu (FR3, Dan 12-12), the saved-row history
  with PB badges (FR2), and the Thames journey (FR5/FR6).
  Only rows saved in VirtualRow count toward PBs and the journey (Dan 12-12).
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { Effect, Either } from 'effect';
  import { getAuth } from './authContext';
  import { authService } from '../adapters/authService';
  import { loadSessionStreams, loadSummaries as defaultLoadSummaries } from '../adapters/localStorageWorkoutStore';
  import { loadProgress, rebuildProgress, lifetimeMetres, type ProgressRecord } from '../adapters/progressStore';
  import {
    intervalsIcuCalendarService,
    mergeLocalRows,
    type CalendarAuth,
    type CalendarRange,
    type CalendarFetchError,
  } from '../adapters/intervalsIcuCalendarService';
  import { STANDARD_PIECES } from '../domain/bestEfforts';
  import { monthCalendar, type CalendarRow } from '../domain/trainingCalendar';
  import { journeyProgress, stagesOf, type Journey } from '../domain/journeys';
  import { loadThamesJourney } from './thamesJourney';
  import { journeyMapPercent, journeyPlaces, journeyRoute } from './journeyMap';
  import { formatPieceResult, formatTenths } from './progressFormat';
  import RouteMap from './RouteMap.svelte';
  import RankingsPanel from './RankingsPanel.svelte';
  import { RankingsService } from '../adapters/rankingsService';
  import type { WorkoutSummary } from '../types';
  import SignInPrompt from './SignInPrompt.svelte';
  import './ProgressPage.css';

  interface Props {
    /** Test seams; the defaults are the real stores and services. */
    loadSummaries?: (userId: string) => WorkoutSummary[];
    fetchCalendar?: (athleteId: string, oldest: Date, newest: Date) => Effect.Effect<CalendarRange, CalendarFetchError>;
    loadJourney?: () => Promise<Journey>;
    now?: () => Date;
  }

  const calendarAuth: CalendarAuth = authService;
  // #1337 — opt-in rankings, through the Worker (hidden on a build without one).
  const rankings = new RankingsService({ getAccessToken: () => authService.getAccessToken() });

  let {
    loadSummaries = defaultLoadSummaries,
    fetchCalendar = (athleteId, oldest, newest) => intervalsIcuCalendarService.fetchRange(calendarAuth, athleteId, oldest, newest),
    loadJourney = loadThamesJourney,
    now = () => new Date(),
  }: Props = $props();

  const auth = getAuth();
  const userId = $derived(auth.user?.id ?? null);

  let summaries = $state<WorkoutSummary[]>([]);
  let record = $state<ProgressRecord | null>(null);
  let journey = $state<Journey | null>(null);
  // svelte-ignore state_referenced_locally
  let month = $state({ year: now().getFullYear(), month: now().getMonth() + 1 });
  let calendarRows = $state<CalendarRow[]>([]);
  let calendarStatus = $state<'idle' | 'loading' | 'ready' | 'error'>('idle');
  let calendarError = $state<string | null>(null);

  const saved = $derived(summaries.filter((s) => !s.isActive));
  const history = $derived([...saved].sort((a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime()));
  const lifetime = $derived(lifetimeMetres(saved));
  const progress = $derived(journey ? journeyProgress(journey, lifetime) : null);
  const stages = $derived(journey ? stagesOf(journey) : []);
  const calendar = $derived(monthCalendar(month.year, month.month, calendarRows));
  const monthLabel = $derived(new Date(month.year, month.month - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }));

  const bestFor = (id: string) => record?.bests.find((b) => b.pieceId === id) ?? null;
  const pieceLabel = (id: string): string => STANDARD_PIECES.find((p) => p.id === id)?.label ?? id;
  const km = (m: number): string => (m / 1000).toLocaleString('en-GB', { maximumFractionDigits: 1 });
  const day = (ms: number | Date): string => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

  async function loadCalendar(uid: string): Promise<void> {
    const first = calendar.weeks[0]?.days[0]?.date;
    const lastWeek = calendar.weeks[calendar.weeks.length - 1];
    const last = lastWeek?.days[6]?.date;
    if (!first || !last) return;
    const oldest = new Date(`${first}T00:00:00`);
    const newest = new Date(`${last}T23:59:59`);
    calendarStatus = 'loading';
    calendarError = null;
    const outcome = await Effect.runPromise(Effect.either(fetchCalendar(uid, oldest, newest)));
    const range = { oldest: oldest.getTime(), newest: newest.getTime() };
    if (Either.isRight(outcome)) {
      calendarRows = mergeLocalRows(outcome.right.rows, outcome.right.externalIds, saved, range);
      calendarStatus = 'ready';
    } else {
      // intervals.icu unreachable: still show this device's saved rows.
      calendarRows = mergeLocalRows([], new Set(), saved, range);
      calendarError = outcome.left._tag === 'CalendarAuthExpired' ? outcome.left.message : 'intervals.icu could not be reached; showing rows saved on this device.';
      calendarStatus = 'error';
    }
  }

  function shiftMonth(delta: number): void {
    const d = new Date(month.year, month.month - 1 + delta, 1);
    month = { year: d.getFullYear(), month: d.getMonth() + 1 };
    if (userId) void loadCalendar(userId);
  }

  onMount(() => {
    void loadJourney().then((j) => (journey = j));
    const uid = userId;
    if (!uid) return;
    summaries = loadSummaries(uid);
    record = loadProgress(uid);
    if (!record) {
      void rebuildProgress(uid, summaries, async (id) => (await loadSessionStreams(id))?.samples ?? null).then((r) => (record = r));
    }
    void loadCalendar(uid);
  });
</script>

<main class="progress-page" data-testid="progress-page" aria-labelledby="progress-heading">
  <header class="progress-page__header">
    <h1 id="progress-heading">Progress</h1>
  </header>

  {#if !userId}
    <!-- #1515 (UX-07) FR1 — what Progress is, and the sign-in in the page. -->
    <SignInPrompt
      title="Your progress"
      lines={[
        'Your personal bests over the standard pieces, your intervals.icu training calendar and your journey down the Thames.',
        'Sign in with intervals.icu to keep your rows, personal bests and Thames journey.',
      ]}
      testid="progress-signed-out"
      onSignIn={() => void auth.login()}
    />
  {:else}
    <section class="progress-section" aria-labelledby="progress-pbs">
      <h2 id="progress-pbs">Personal bests</h2>
      <table class="progress-pbs" data-testid="progress-pbs">
        <thead><tr><th scope="col">Piece</th><th scope="col">Best</th><th scope="col">Set</th></tr></thead>
        <tbody>
          {#each STANDARD_PIECES as piece (piece.id)}
            {@const pb = bestFor(piece.id)}
            <tr data-testid="pb-row-{piece.id}">
              <th scope="row">{piece.label}</th>
              <td>{pb ? formatPieceResult(pb) : '–'}</td>
              <td>{pb ? day(pb.achievedAt) : ''}</td>
            </tr>
          {/each}
        </tbody>
      </table>
      <p class="progress-note">Including the best stretch inside longer rows.</p>
    </section>

    {#if rankings.available}
      <RankingsPanel
        service={rankings}
        bests={record?.bests ?? []}
        loadSamples={async (id) => (await loadSessionStreams(id))?.samples ?? null}
        defaultName={auth.user?.name ?? ''}
      />
    {/if}

    <section class="progress-section" aria-labelledby="progress-calendar">
      <div class="progress-calendar__bar">
        <button type="button" class="progress-calendar__nav" onclick={() => shiftMonth(-1)} aria-label="Previous month">‹</button>
        <h2 id="progress-calendar">{monthLabel}</h2>
        <button type="button" class="progress-calendar__nav" onclick={() => shiftMonth(1)} aria-label="Next month">›</button>
      </div>
      {#if calendarStatus === 'loading'}
        <p class="progress-note">Loading your intervals.icu calendar…</p>
      {:else if calendarError}
        <p class="progress-note progress-note--warn" data-testid="calendar-error">{calendarError}</p>
      {/if}
      <table class="progress-calendar" data-testid="progress-calendar">
        <thead>
          <tr>
            {#each ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as d (d)}<th scope="col">{d}</th>{/each}
            <th scope="col">Week</th>
          </tr>
        </thead>
        <tbody>
          {#each calendar.weeks as week (week.week)}
            <tr data-testid="calendar-week-{week.week}">
              {#each week.days as d (d.date)}
                <td class:progress-calendar__out={!d.inMonth}>
                  <span class="progress-calendar__date">{Number(d.date.slice(8))}</span>
                  {#each d.rows as r (r.id)}
                    <span
                      class="progress-calendar__row"
                      class:progress-calendar__row--planned={r.planned}
                      class:progress-calendar__row--local={r.source === 'local'}
                      title={r.name ?? ''}
                    >
                      {r.planned ? (r.name ?? 'Planned') : `${km(r.distance)} km`}
                    </span>
                  {/each}
                </td>
              {/each}
              <td class="progress-calendar__total" data-testid="week-total-{week.week}">
                {week.total.rows > 0 ? `${km(week.total.metres)} km` : ''}
                {#if week.total.rows > 0}<span>{formatTenths(week.total.seconds).replace(/\.\d$/, '')}</span>{/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
      <p class="progress-note">From intervals.icu. Dashed: saved here, not uploaded yet. Italic: planned.</p>
    </section>

    <section class="progress-section" aria-labelledby="progress-journey">
      <h2 id="progress-journey">The Thames, source to sea</h2>
      {#if journey && progress}
        <p data-testid="journey-progress">
          {km(progress.metres)} of {km(journey.totalMetres)} km · stage {progress.stageIndex + 1} of {stages.length}
          {#if progress.complete}· you reached the sea{:else if progress.next}· next: {progress.next.name} in {km(progress.next.metres - progress.metres)} km{/if}
        </p>
        <div class="progress-journey__map">
          <RouteMap route={journeyRoute(journey)} progressPercent={journeyMapPercent(journey, progress.metres)} places={journeyPlaces(journey)} />
        </div>
        <ol class="progress-stages">
          {#each stages as s (s.index)}
            <li class:progress-stages__locked={s.index >= progress.stagesUnlocked} data-testid="journey-stage-{s.index + 1}">
              Stage {s.index + 1}: {s.from} to {s.to}
              {#if s.index >= progress.stagesUnlocked}<span> · opens at {km(s.startMetres)} km</span>{/if}
            </li>
          {/each}
        </ol>
        <p class="progress-note">River line, locks and bridges from OpenStreetMap ({journey.source}).</p>
      {:else}
        <p class="progress-note">Loading the river…</p>
      {/if}
    </section>

    <section class="progress-section" aria-labelledby="progress-history">
      <h2 id="progress-history">Your rows</h2>
      {#if history.length === 0}
        <p class="progress-note">No saved rows yet.</p>
      {:else}
        <ul class="progress-history" data-testid="progress-history">
          {#each history.slice(0, 50) as s (s.id)}
            {@const pbs = record?.pbsBySession[s.id] ?? []}
            <li data-testid="history-row">
              <span>{day(s.startTime)}</span>
              <span>{s.routeName}</span>
              <span>{km(s.distance)} km</span>
              {#each pbs as id (id)}<span class="progress-pb-badge" data-testid="pb-badge">PB {pieceLabel(id)}</span>{/each}
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {/if}
</main>
