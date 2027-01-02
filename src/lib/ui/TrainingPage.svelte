<!--
  #1674 FR10 — the Training tab. Two states, decided from the athlete's
  intervals.icu calendar (D7: the plan's sessions carry VirtualRow's external
  ids, nothing is stored anywhere else):
    - no active plan: the plan picker (menu, preview, personalise, push);
    - an active plan: its outline with Cancel plan, and the simplified,
      read-only weekly training calendar underneath (FR12).
  Signed out: the picker in browse/preview mode with a sign-in prompt (FR9).
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { Either, type Effect } from 'effect';
  import { getAuth } from './authContext';
  import { authService } from '../adapters/authService';
  import { runEither } from '../entry/runEffect';
  import { loadSummaries as defaultLoadSummaries } from '../adapters/localStorageWorkoutStore';
  import { loadProgress } from '../adapters/progressStore';
  import {
    intervalsIcuCalendarService,
    mergeLocalRows,
    type CalendarRange,
    type CalendarFetchError,
  } from '../adapters/intervalsIcuCalendarService';
  import { intervalsIcuZonesService, type ZonesFetchError } from '../adapters/intervalsIcuZonesService';
  import {
    intervalsIcuPlanService,
    INTERVALS_CALENDAR_URL,
    type PlanCallError,
    type PlanPushIncomplete,
  } from '../adapters/intervalsIcuPlanService';
  import { trainingPlanCatalogueService, type CatalogueLoadError } from '../adapters/trainingPlanCatalogueService';
  import { sessionSeconds, type TrainingPlan } from '../domain/trainingPlanFormat';
  import {
    activePlanFrom,
    addDays,
    currentWeek,
    futureEvents,
    mondayOf,
    newInstanceId,
    planEvents,
    scheduleSessions,
    ymdOf,
    type ActivePlan,
    type PlanCalendarEvent,
    type PlannedEventBody,
  } from '../domain/trainingPlanSchedule';
  import { planWeekCalendar, type CalendarRow, type PlanCalendarSession } from '../domain/trainingCalendar';
  import type { WorkoutSummary } from '../types';
  import TrainingPlanPicker from './TrainingPlanPicker.svelte';
  import TrainingPlanOutline from './TrainingPlanOutline.svelte';
  import TrainingWeekCalendar from './TrainingWeekCalendar.svelte';
  import { format2kTime, type CommitOutcome, type CommitRequest } from './trainingPlanText';
  import './TrainingPage.css';

  /** The website's "add a training plan" page (FR13). */
  const HOW_TO_ADD_PLAN = '/virtualrow/training-plans.html';

  interface Props {
    /** Test seams; the defaults are the real catalogue and intervals.icu services. */
    loadPlans?: () => Effect.Effect<readonly TrainingPlan[], CatalogueLoadError>;
    fetchPlanEvents?: (athleteId: string, oldest: Date, newest: Date) => Effect.Effect<PlanCalendarEvent[], PlanCallError>;
    pushEvents?: (athleteId: string, events: readonly PlannedEventBody[], onProgress: (pushed: number, total: number) => void) => Effect.Effect<number, PlanPushIncomplete>;
    deleteEvents?: (athleteId: string, externalIds: readonly string[]) => Effect.Effect<number, PlanCallError>;
    fetchCalendar?: (athleteId: string, oldest: Date, newest: Date) => Effect.Effect<CalendarRange, CalendarFetchError>;
    fetchZones?: (athleteId: string) => Effect.Effect<readonly number[] | null, ZonesFetchError>;
    loadSummaries?: (userId: string) => WorkoutSummary[];
    now?: () => Date;
    random?: () => number;
  }

  let {
    loadPlans = () => trainingPlanCatalogueService.load(),
    fetchPlanEvents = (id, oldest, newest) => intervalsIcuPlanService.fetchPlanEvents(authService, id, oldest, newest),
    pushEvents = (id, events, onProgress) => intervalsIcuPlanService.push(authService, id, events, onProgress),
    deleteEvents = (id, ids) => intervalsIcuPlanService.deleteEvents(authService, id, ids),
    fetchCalendar = (id, oldest, newest) => intervalsIcuCalendarService.fetchRange(authService, id, oldest, newest),
    fetchZones = (id) => intervalsIcuZonesService.fetchRowingZones(authService, id),
    loadSummaries = defaultLoadSummaries,
    now = () => new Date(),
    random = Math.random,
  }: Props = $props();

  const auth = getAuth();
  const userId = $derived(auth.user?.id ?? null);
  // svelte-ignore state_referenced_locally
  const today = ymdOf(now());

  /** How far back and ahead the calendar is searched for a plan's sessions. */
  const LOOK_BACK_DAYS = 180;
  const LOOK_AHEAD_DAYS = 400;

  /** The plan catalogue, loaded from the training-plans repository's site. */
  let plans = $state<readonly TrainingPlan[]>([]);
  let plansStatus = $state<'loading' | 'ready' | 'error'>('loading');

  let status = $state<'loading' | 'ready' | 'error'>('loading');
  let loadError = $state<string | null>(null);
  let active = $state<ActivePlan | null>(null);
  let rows = $state<CalendarRow[]>([]);
  let calendarLoading = $state(false);
  let calendarError = $state<string | null>(null);
  let hrZones = $state<readonly number[] | null>(null);
  let benchmarkDefault = $state('');
  /** The instance a failed push used, so a retry upserts the same sessions. */
  let pendingInstance: string | null = null;

  const activeCatalogue = $derived(active ? (plans.find((p) => p.id === active?.planId) ?? null) : null);
  const weekCount = $derived(active ? (activeCatalogue?.weeks ?? Math.max(...active.events.map((e) => e.ref.week))) : 0);

  const calendarSessions = $derived<PlanCalendarSession[]>(
    active
      ? active.events.map((e) => {
          const s = activeCatalogue?.schedule[e.ref.week - 1]?.sessions[e.ref.session - 1];
          return { date: e.date, week: e.ref.week, session: e.ref.session, title: s?.title ?? e.name, seconds: s ? sessionSeconds(s) : 0 };
        })
      : [],
  );
  const weeks = $derived(active ? planWeekCalendar(mondayOf(active.firstDate), weekCount, calendarSessions, rows, today) : []);
  const allSessions = $derived(weeks.flatMap((w) => w.days.flatMap((d) => d.sessions)));
  const sessionsDone = $derived(allSessions.filter((s) => s.state === 'done').length);
  const sessionsSoFar = $derived(allSessions.filter((s) => s.date <= today).length);

  function describe(e: { _tag: string; message?: string }): string {
    if (e._tag === 'PlanAuthExpired' || e._tag === 'CalendarAuthExpired') return e.message ?? 'Your intervals.icu session expired — sign in again.';
    if (e._tag === 'PlanRejected') return `intervals.icu refused the request${e.message ? ` (${e.message})` : ''}.`;
    return 'intervals.icu could not be reached.';
  }

  function loadCalendar(uid: string, plan: ActivePlan): void {
    const oldest = new Date(`${mondayOf(plan.firstDate)}T00:00:00`);
    const newest = new Date(`${addDays(mondayOf(plan.firstDate), weekCount * 7 - 1)}T23:59:59`);
    const range = { oldest: oldest.getTime(), newest: newest.getTime() };
    const saved = loadSummaries(uid);
    calendarLoading = true;
    calendarError = null;
    void runEither(fetchCalendar(uid, oldest, newest)).then((out) => {
      calendarLoading = false;
      if (Either.isRight(out)) rows = mergeLocalRows(out.right.rows, out.right.externalIds, saved, range);
      else {
        rows = mergeLocalRows([], new Set(), saved, range);
        calendarError = `${describe(out.left)} Showing rows saved on this device.`;
      }
    });
  }

  function loadPlan(uid: string): Promise<void> {
    status = 'loading';
    loadError = null;
    const oldest = new Date(`${addDays(today, -LOOK_BACK_DAYS)}T00:00:00`);
    const newest = new Date(`${addDays(today, LOOK_AHEAD_DAYS)}T23:59:59`);
    return runEither(fetchPlanEvents(uid, oldest, newest)).then((out) => {
      if (Either.isLeft(out)) {
        status = 'error';
        loadError = describe(out.left);
        return;
      }
      active = activePlanFrom(out.right, today);
      status = 'ready';
      if (active) loadCalendar(uid, active);
    });
  }

  async function commit(request: CommitRequest, onProgress: (pushed: number, total: number) => void): Promise<CommitOutcome> {
    const uid = userId;
    if (!uid) return { ok: false, pushed: 0, total: 0, message: 'Sign in with intervals.icu first.' };
    const scheduled = scheduleSessions(request.plan, request.schedule);
    if (!scheduled.ok) return { ok: false, pushed: 0, total: 0, message: 'Check the dates and rowing days.' };
    const first = scheduled.sessions[0]?.date ?? today;
    const instance = pendingInstance ?? newInstanceId(mondayOf(first), random);
    // A retry re-sends the same instance, so nothing is duplicated (FR6).
    pendingInstance = instance;
    const events = planEvents(request.plan, scheduled.sessions, { targets: request.targets, benchmarkSplit: request.benchmarkSplit }, instance);
    const out = await runEither(pushEvents(uid, events, onProgress));
    if (Either.isLeft(out)) {
      return { ok: false, pushed: out.left.pushed, total: out.left.total, message: describe(out.left.cause) };
    }
    pendingInstance = null;
    await loadPlan(uid);
    return { ok: true };
  }
  async function cancel(): Promise<string | null> {
    const uid = userId;
    const plan = active;
    if (!uid || !plan) return null;
    const out = await runEither(deleteEvents(uid, futureEvents(plan, today).map((e) => e.externalId)));
    if (Either.isLeft(out)) return describe(out.left);
    active = null;
    rows = [];
    return null;
  }

  function loadCatalogue(): void {
    plansStatus = 'loading';
    void runEither(loadPlans()).then((out) => {
      if (Either.isRight(out)) {
        plans = out.right;
        plansStatus = 'ready';
      } else plansStatus = 'error';
    });
  }

  onMount(() => {
    loadCatalogue();
    const uid = userId;
    if (!uid) {
      status = 'ready';
      return;
    }
    const best = loadProgress(uid)?.bests.find((b) => b.pieceId === '2k');
    if (best) benchmarkDefault = format2kTime(best.seconds);
    void runEither(fetchZones(uid)).then((out) => {
      if (Either.isRight(out)) hrZones = out.right;
    });
    void loadPlan(uid);
  });
</script>

<main class="training-page" data-testid="training-page" aria-labelledby="training-heading">
  <header class="training-page__header">
    <h1 id="training-heading">Training</h1>
  </header>

  {#if status === 'loading'}
    <p class="training-note" data-testid="training-loading">Looking for your training plan on intervals.icu…</p>
  {:else if status === 'error'}
    <div class="training-section" role="alert" data-testid="training-error">
      <p>{loadError}</p>
      <button type="button" class="training-secondary" onclick={() => userId && void loadPlan(userId)}>Try again</button>
    </div>
  {:else if active}
    <TrainingPlanOutline
      plan={activeCatalogue}
      planId={active.planId}
      firstDate={active.firstDate}
      lastDate={active.lastDate}
      currentWeek={currentWeek(active, weekCount, today)}
      weeks={weekCount}
      {sessionsDone}
      {sessionsSoFar}
      sessionsTotal={active.events.length}
      futureCount={futureEvents(active, today).length}
      onCancel={cancel}
    />
    <TrainingWeekCalendar {weeks} intervalsHref={INTERVALS_CALENDAR_URL} loading={calendarLoading} error={calendarError} />
  {:else if plansStatus === 'loading'}
    <p class="training-note" data-testid="plans-loading">Loading training plans…</p>
  {:else if plansStatus === 'error'}
    <div class="training-section" role="alert" data-testid="plans-error">
      <p>The training plans could not be loaded. Check your connection and try again.</p>
      <button type="button" class="training-secondary" onclick={loadCatalogue}>Try again</button>
    </div>
  {:else}
    <TrainingPlanPicker
      {plans}
      signedIn={userId !== null}
      hrZonesAvailable={hrZones !== null && hrZones.length > 0}
      {benchmarkDefault}
      {today}
      onCommit={commit}
      onSignIn={() => void auth.login()}
      howToHref={HOW_TO_ADD_PLAN}
    />
  {/if}
</main>
