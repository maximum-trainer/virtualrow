<!--
  #1674 FR7 — the active plan's outline: name, distance and level, dates,
  the current week and sessions done, and Cancel plan. Cancelling asks first
  and removes only the sessions still to come from intervals.icu (D5).
-->
<script lang="ts">
  import { DISTANCE_LABELS, LEVEL_LABELS, type TrainingPlan } from '../domain/trainingPlanFormat';
  import { formatDay } from './trainingPlanText';

  interface Props {
    /** The catalogue plan, or null if it has since been removed from the repo. */
    plan: TrainingPlan | null;
    planId: string;
    firstDate: string;
    lastDate: string;
    currentWeek: number;
    weeks: number;
    sessionsDone: number;
    sessionsSoFar: number;
    sessionsTotal: number;
    futureCount: number;
    onCancel: () => Promise<string | null>;
  }

  let { plan, planId, firstDate, lastDate, currentWeek, weeks, sessionsDone, sessionsSoFar, sessionsTotal, futureCount, onCancel }: Props = $props();

  let confirming = $state(false);
  let cancelling = $state(false);
  let error = $state<string | null>(null);

  async function cancel(): Promise<void> {
    cancelling = true;
    error = await onCancel();
    cancelling = false;
    if (error === null) confirming = false;
  }
</script>

<section class="training-section" aria-labelledby="training-plan-heading" data-testid="training-outline">
  <h2 id="training-plan-heading">{plan?.name ?? planId}</h2>
  {#if plan}<p class="training-note">{DISTANCE_LABELS[plan.distance]} · {LEVEL_LABELS[plan.level]} · {plan.sessionsPerWeek} sessions a week</p>{/if}
  <dl class="training-outline">
    <div><dt>Dates</dt><dd data-testid="training-outline-dates">{formatDay(firstDate)} to {formatDay(lastDate)}</dd></div>
    <div><dt>Week</dt><dd data-testid="training-outline-week">{currentWeek} of {weeks}</dd></div>
    <div><dt>Sessions</dt><dd data-testid="training-outline-sessions">{sessionsDone} of {sessionsSoFar} done so far · {sessionsTotal} in the plan</dd></div>
  </dl>
  {#if plan}<p class="training-note">{plan.description}</p>{/if}

  {#if futureCount === 0}
    <p class="training-note" data-testid="training-ends-today">Today is the plan's last session.</p>
  {:else if !confirming}
    <button type="button" class="training-secondary" onclick={() => (confirming = true)} data-testid="training-cancel">Cancel plan</button>
  {:else}
    <div class="training-confirm" role="group" aria-label="Cancel plan">
      <p>
        Remove the {futureCount} session{futureCount === 1 ? '' : 's'} still to come from your intervals.icu calendar? Today's and past sessions stay.
      </p>
      <button type="button" class="training-danger" disabled={cancelling} onclick={() => void cancel()} data-testid="training-cancel-confirm">
        {cancelling ? 'Cancelling…' : 'Yes, cancel plan'}
      </button>
      <button type="button" class="training-secondary" disabled={cancelling} onclick={() => (confirming = false)} data-testid="training-cancel-keep">Keep plan</button>
      {#if error}<p class="training-note training-note--warn" role="alert" data-testid="training-cancel-error">{error}</p>{/if}
    </div>
  {/if}
</section>
