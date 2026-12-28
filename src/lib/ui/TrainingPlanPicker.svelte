<!--
  #1674 FR2–FR5, FR9 — the Training tab with no active plan: the plan menu
  filtered by distance and experience level, a week-by-week preview, the
  personalising form (start or goal date, rowing days, target types) and the
  commit that pushes the plan to intervals.icu. Guests browse and preview;
  committing asks them to sign in (D4).
-->
<script lang="ts">
  import {
    DISTANCE_LABELS,
    LEVEL_LABELS,
    PLAN_DISTANCES,
    PLAN_LEVELS,
    sessionSeconds,
    flatSteps,
    type PlanDistance,
    type PlanLevel,
    type TrainingPlan,
  } from '../domain/trainingPlanFormat';
  import {
    defaultWeekdays,
    nextMonday,
    planHasTarget,
    scheduleSessions,
    splitFrom2k,
    type ScheduleOptions,
  } from '../domain/trainingPlanSchedule';
  import { describeStep, formatDuration, formatShortDay, planSubtitle, WEEKDAY_NAMES, type CommitOutcome, type CommitRequest } from './trainingPlanText';

  interface Props {
    plans: readonly TrainingPlan[];
    signedIn: boolean;
    /** Whether the athlete has heart-rate zones on intervals.icu (heart rate is offered only then). */
    hrZonesAvailable: boolean;
    /** A 2 km time to pre-fill the pace benchmark, e.g. "7:10.0". */
    benchmarkDefault?: string;
    /** `YYYY-MM-DD`, the athlete's local today. */
    today: string;
    onCommit: (request: CommitRequest, onProgress: (pushed: number, total: number) => void) => Promise<CommitOutcome>;
    onSignIn: () => void;
    /** Where the "add a plan" instructions live (FR13). */
    howToHref: string;
  }

  let { plans, signedIn, hrZonesAvailable, benchmarkDefault = '', today, onCommit, onSignIn, howToHref }: Props = $props();

  let distance = $state<PlanDistance | null>(null);
  let level = $state<PlanLevel | null>(null);
  let selectedId = $state<string | null>(null);

  const filtered = $derived(plans.filter((p) => (distance === null || p.distance === distance) && (level === null || p.level === level)));
  const selected = $derived(plans.find((p) => p.id === selectedId) ?? null);

  // Personalising (FR4).
  // svelte-ignore state_referenced_locally
  let mode = $state<'start' | 'goal'>('start');
  // svelte-ignore state_referenced_locally
  let startDate = $state(nextMonday(today));
  let goalDate = $state('');
  let weekdays = $state<number[]>([]);
  let useRate = $state(true);
  let useHr = $state(false);
  let usePace = $state(false);
  // svelte-ignore state_referenced_locally
  let benchmark = $state(benchmarkDefault);

  let pushing = $state(false);
  let progress = $state<{ pushed: number; total: number } | null>(null);
  let failure = $state<{ pushed: number; total: number; message: string } | null>(null);

  function choose(plan: TrainingPlan): void {
    selectedId = plan.id;
    weekdays = defaultWeekdays(plan.sessionsPerWeek);
    useRate = planHasTarget(plan, 'rate');
    useHr = false;
    usePace = false;
    failure = null;
    progress = null;
  }

  function toggleDay(d: number): void {
    weekdays = weekdays.includes(d) ? weekdays.filter((x) => x !== d) : [...weekdays, d].sort((a, b) => a - b);
  }

  const benchmarkSplit = $derived(splitFrom2k(benchmark));
  const scheduleOptions = $derived<ScheduleOptions>(mode === 'goal' ? { startDate: '', goalDate, weekdays } : { startDate, weekdays });
  const scheduled = $derived(selected ? scheduleSessions(selected, scheduleOptions) : null);
  const firstDate = $derived(scheduled?.ok ? scheduled.sessions[0]?.date ?? null : null);
  const lastDate = $derived(scheduled?.ok ? scheduled.sessions[scheduled.sessions.length - 1]?.date ?? null : null);

  const problem = $derived.by((): string | null => {
    if (!selected || !scheduled) return null;
    if (!useRate && !useHr && !usePace) return 'Choose at least one target type.';
    if (!scheduled.ok) {
      if (scheduled.error === 'weekdays') return `Pick ${selected.sessionsPerWeek} rowing days.`;
      if (scheduled.error === 'goal') return 'Enter the goal date.';
      return 'Enter the start date.';
    }
    if (firstDate !== null && firstDate < today) return mode === 'goal' ? 'That goal date is too soon for this plan.' : 'The start date is in the past.';
    if (usePace && benchmarkSplit === null) return 'Enter your 2 km time (m:ss) for pace targets.';
    return null;
  });

  async function commit(): Promise<void> {
    if (!selected || problem !== null) return;
    pushing = true;
    failure = null;
    progress = { pushed: 0, total: 0 };
    const outcome = await onCommit(
      {
        plan: selected,
        schedule: scheduleOptions,
        targets: { rate: useRate, hr: useHr && hrZonesAvailable, pace: usePace },
        benchmarkSplit: usePace ? (benchmarkSplit ?? undefined) : undefined,
      },
      (pushed, total) => (progress = { pushed, total }),
    );
    pushing = false;
    if (!outcome.ok) failure = { pushed: outcome.pushed, total: outcome.total, message: outcome.message };
  }
</script>

<section class="training-section" aria-labelledby="training-pick" data-testid="training-picker">
  <h2 id="training-pick">Choose a training plan</h2>
  <p class="training-note">Pick a distance and your experience. Your plan goes onto your intervals.icu calendar, and each day's session loads from "Load today's workout" on the Row screen.</p>

  <div class="training-filters">
    <div class="training-filter" role="group" aria-label="Distance">
      <button type="button" class="training-chip" aria-pressed={distance === null} onclick={() => (distance = null)} data-testid="plan-distance-all">All distances</button>
      {#each PLAN_DISTANCES as d (d)}
        <button type="button" class="training-chip" aria-pressed={distance === d} onclick={() => (distance = d)} data-testid="plan-distance-{d}">{DISTANCE_LABELS[d]}</button>
      {/each}
    </div>
    <div class="training-filter" role="group" aria-label="Experience level">
      <button type="button" class="training-chip" aria-pressed={level === null} onclick={() => (level = null)} data-testid="plan-level-all">All levels</button>
      {#each PLAN_LEVELS as l (l)}
        <button type="button" class="training-chip" aria-pressed={level === l} onclick={() => (level = l)} data-testid="plan-level-{l}">{LEVEL_LABELS[l]}</button>
      {/each}
    </div>
  </div>

  {#if filtered.length === 0}
    <p class="training-empty" data-testid="plan-empty">
      No {distance ? DISTANCE_LABELS[distance] : ''} plan for {level ? LEVEL_LABELS[level].toLowerCase() : 'that level'} rowers yet. Try another level, or
      <a href={howToHref}>add one</a>.
    </p>
  {:else}
    <ul class="training-cards" data-testid="plan-cards">
      {#each filtered as plan (plan.id)}
        {@const week1 = plan.schedule[0]}
        <li>
          <button type="button" class="training-card" class:training-card--selected={plan.id === selectedId} aria-pressed={plan.id === selectedId} onclick={() => choose(plan)} data-testid="plan-card-{plan.id}">
            <span class="training-card__name">{plan.name}</span>
            <span class="training-card__meta">{planSubtitle(plan)}</span>
            <span class="training-card__desc">{plan.description}</span>
            {#if week1}
              <span class="training-card__week">
                Week 1: {week1.sessions.map((s) => s.title).join(', ')} · about {formatDuration(week1.sessions.reduce((sum, s) => sum + sessionSeconds(s), 0))}
              </span>
            {/if}
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</section>

{#if selected}
  <section class="training-section" aria-labelledby="training-preview" data-testid="plan-preview">
    <h2 id="training-preview">{selected.name}</h2>
    <p class="training-note">{planSubtitle(selected)}</p>

    <form
      class="training-form"
      onsubmit={(e) => {
        e.preventDefault();
        void commit();
      }}
    >
      <fieldset>
        <legend>When</legend>
        <label><input type="radio" name="plan-mode" value="start" bind:group={mode} /> Start on</label>
        <label><input type="radio" name="plan-mode" value="goal" bind:group={mode} data-testid="plan-mode-goal" /> Finish on a goal or race date</label>
        {#if mode === 'start'}
          <label class="training-field">Start date <input type="date" bind:value={startDate} min={today} data-testid="plan-start-date" /></label>
        {:else}
          <label class="training-field">Goal date <input type="date" bind:value={goalDate} min={today} data-testid="plan-goal-date" /></label>
        {/if}
      </fieldset>

      <fieldset>
        <legend>Rowing days ({selected.sessionsPerWeek} a week)</legend>
        <div class="training-days">
          {#each WEEKDAY_NAMES as name, d (name)}
            <label class="training-day"><input type="checkbox" checked={weekdays.includes(d)} onchange={() => toggleDay(d)} data-testid="plan-day-{d}" /> {name}</label>
          {/each}
        </div>
      </fieldset>

      <fieldset>
        <legend>Targets</legend>
        <label><input type="checkbox" bind:checked={useRate} data-testid="plan-target-rate" /> Stroke rate</label>
        <label>
          <input type="checkbox" bind:checked={useHr} disabled={!hrZonesAvailable} data-testid="plan-target-hr" /> Heart rate
          {#if !hrZonesAvailable}<span class="training-note">(set your rowing heart-rate zones in intervals.icu first)</span>{/if}
        </label>
        <label><input type="checkbox" bind:checked={usePace} data-testid="plan-target-pace" /> Pace</label>
        {#if usePace}
          <label class="training-field">Your 2 km time <input type="text" inputmode="decimal" placeholder="7:30.0" bind:value={benchmark} data-testid="plan-benchmark" /></label>
        {/if}
      </fieldset>

      {#if firstDate && lastDate && !problem}
        <p class="training-note" data-testid="plan-dates">{formatShortDay(firstDate)} to {formatShortDay(lastDate)}</p>
      {/if}
      {#if problem}<p class="training-note training-note--warn" data-testid="plan-problem">{problem}</p>{/if}

      {#if !signedIn}
        <p class="training-note">Sign in with intervals.icu to put this plan on your calendar.</p>
        <button type="button" class="training-primary" onclick={onSignIn} data-testid="plan-sign-in">Sign in with intervals.icu</button>
      {:else}
        <button type="submit" class="training-primary" disabled={pushing || problem !== null} data-testid="plan-commit">
          {pushing ? 'Adding to intervals.icu…' : 'Start this plan'}
        </button>
      {/if}
      {#if pushing && progress && progress.total > 0}
        <p class="training-note" role="status" data-testid="plan-progress">Added {progress.pushed} of {progress.total} sessions…</p>
      {/if}
      {#if failure}
        <div class="training-note training-note--warn" role="alert" data-testid="plan-failure">
          {failure.message}
          {#if failure.pushed > 0}Added {failure.pushed} of {failure.total} sessions; trying again won't duplicate them.{/if}
          <button type="button" class="training-secondary" onclick={() => void commit()} data-testid="plan-retry">Try again</button>
        </div>
      {/if}
    </form>

    <ol class="training-weeks" data-testid="plan-weeks">
      {#each selected.schedule as week (week.number)}
        <li>
          <h3>Week {week.number}</h3>
          <ol class="training-sessions">
            {#each week.sessions as session (session.number)}
              <li data-testid="plan-session">
                <strong>{session.title}</strong> · {formatDuration(sessionSeconds(session))}
                <ul class="training-steps">
                  {#each session.items as item, i (i)}
                    {#if item.type === 'step'}
                      <li>{describeStep(item, usePace ? benchmarkSplit : null)}</li>
                    {:else}
                      <li>
                        {item.reps} ×
                        <ul>{#each item.steps as st, j (j)}<li>{describeStep(st, usePace ? benchmarkSplit : null)}</li>{/each}</ul>
                      </li>
                    {/if}
                  {/each}
                </ul>
                <span class="training-note">{flatSteps(session).length} steps</span>
              </li>
            {/each}
          </ol>
        </li>
      {/each}
    </ol>
  </section>
{/if}
