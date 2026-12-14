<!--
  The below-rower block panel (issue #445, FR4), Svelte-runes port of
  WorkoutBlockPanel.tsx for the #542 UI-shell rebuild.

  Pinned to the bottom of the row stage (D5(a)), it carries the workout's
  context while the rower rows: the block timeline, a current-block card with
  the block's label / type / intensity / prescribed targets / elapsed and
  remaining seconds, and two "prescribed vs actual" tiles — pace and power —
  that read out the athlete's live number under the block's prescribed value
  (D4(b)).

  The panel only *reads* the port-independent workout state; the FTMS / PM5
  control loop lives in the target controller and writes to the port, so the
  two never fight over the same source of truth (AC8). DOM, classes and copy
  are kept verbatim from the pre-#542 component so the Playwright selectors keep
  resolving (AC2).
-->
<script lang="ts">
  import type { StructuredWorkout, WorkoutProgress, WorkoutSegment } from '../types/index';
  import {
    complianceLabel,
    complianceOf,
    formatRateBand,
    intensityColor,
    intensityLabel,
    intensityMark,
    segmentTypeLabel,
  } from '../utils/workoutPlan';
  import { formatSplit } from '../utils/formatters';
  import './WorkoutBlockPanel.css';

  interface Props {
    workout: StructuredWorkout;
    /** The workout's segments with repeats expanded, in the order they are rowed. */
    segments: WorkoutSegment[];
    progress: WorkoutProgress;
    /**
     * Live pace in seconds per 500 m, or `null` before the first stroke lands.
     * The pace tile shows `—` for actual until this is a positive number.
     */
    currentPaceSecondsPer500: number | null;
    /** Live instantaneous power in watts, or `null` before the first stroke. */
    currentPowerWatts: number | null;
    /**
     * #1139 FR2 — live stroke rate in spm, shown beside the segment's
     * "r18–20" band. `null` (the default) before the first stroke.
     */
    currentRateSpm?: number | null;
    /**
     * #1139 FR3 — live heart rate in bpm, shown beside the rest countdown.
     * `null` (the default) when no strap is paired.
     */
    currentHeartRate?: number | null;
    /**
     * `false` when the ergometer has dropped out, so progress has stalled. The
     * panel keeps rendering but the compliance badge is hidden so a stale "on
     * target" tick does not read as truth.
     */
    deviceConnected: boolean;
    /**
     * `true` when the loaded workout is the signed-out demo-route placeholder
     * (#472 D8a). Shows a visible "Sample workout" prefix and lower-opacity
     * current-block card so the guest can tell this is a sample, not a plan
     * their coach pushed. Defaults false so every existing caller keeps the
     * verbatim DOM Playwright specs assert against.
     */
    isDemo?: boolean;
  }

  let {
    workout,
    segments,
    progress,
    currentPaceSecondsPer500,
    currentPowerWatts,
    currentRateSpm = null,
    currentHeartRate = null,
    deviceConnected,
    isDemo = false,
  }: Props = $props();

  const NO_TARGET_LABEL = '—';

  /** Weight for a timeline step, so a long segment draws wider than a short one. */
  const stepWeight = (segment: WorkoutSegment): number =>
    Math.max(1, segment.duration ?? segment.distance ?? 1);

  const segmentTitle = (segment: WorkoutSegment): string =>
    segment.description?.trim() || segmentTypeLabel(segment.type);

  const formatSeconds = (seconds: number): string => {
    const clamped = Math.max(0, Math.round(seconds));
    const m = Math.floor(clamped / 60);
    const s = clamped % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  /**
   * #1127 FR3 — remaining metres for a distance segment, rounded to the
   * nearest 10 m below 1 km and to 0.1 km above (so a 680 m-into-1 km block
   * reads "Remaining 320 m" instead of the old "Remaining 0:00" that fell
   * out of a `segment.duration` lookup on a distance segment).
   */
  const formatMetresRemaining = (metres: number): string => {
    const clamped = Math.max(0, metres);
    if (clamped >= 1000) {
      return `${(Math.round(clamped / 100) / 10).toFixed(1)} km`;
    }
    return `${Math.round(clamped / 10) * 10} m`;
  };

  const formatPaceValue = (secondsPer500: number | null | undefined): string =>
    typeof secondsPer500 === 'number' && secondsPer500 > 0
      ? formatSplit(secondsPer500)
      : NO_TARGET_LABEL;

  const formatPowerValue = (watts: number | null | undefined): string =>
    typeof watts === 'number' && watts > 0 ? `${Math.round(watts)} W` : NO_TARGET_LABEL;

  const formatRateValue = (spm: number | null | undefined): string =>
    typeof spm === 'number' && spm > 0 ? `r${Math.round(spm)}` : NO_TARGET_LABEL;

  const formatHeartRateValue = (bpm: number | null | undefined): string =>
    typeof bpm === 'number' && bpm > 0 ? `${Math.round(bpm)} bpm` : NO_TARGET_LABEL;

  const formatPaceBand = (min?: number, max?: number): string => {
    if (typeof min === 'number' && typeof max === 'number') {
      if (min === max) return formatSplit(min);
      return `${formatSplit(min)}–${formatSplit(max)}`;
    }
    if (typeof min === 'number') return formatSplit(min);
    if (typeof max === 'number') return formatSplit(max);
    return NO_TARGET_LABEL;
  };

  const segment = $derived(progress.currentSegment);
  const compliance = $derived(complianceOf(progress, segment));
  const finished = $derived(progress.isComplete === true);
  const isDistanceSegment = $derived(
    segment.distance !== undefined && segment.duration === undefined,
  );
  const totalDuration = $derived(segment.duration ?? 0);
  const remainingSeconds = $derived(Math.max(0, totalDuration - progress.segmentElapsedTime));
  /**
   * For a distance segment, `segmentProgress` carries the fraction of the
   * block's metres already rowed (0..100); the metres left over is the only
   * number the rower actually cares about (#1127 FR3). For a time segment,
   * fall back to the mm:ss countdown the panel has always shown.
   */
  const remainingDisplay = $derived(
    isDistanceSegment
      ? `Remaining ${formatMetresRemaining(
          ((100 - Math.min(100, progress.segmentProgress)) / 100) * (segment.distance ?? 0),
        )}`
      : `Remaining ${formatSeconds(remainingSeconds)}`,
  );

  const prescribedPace = $derived(formatPaceBand(segment.targetPaceMin, segment.targetPaceMax));
  const prescribedPower = $derived(
    typeof segment.targetPower === 'number'
      ? `${Math.round(segment.targetPower)} W`
      : NO_TARGET_LABEL,
  );
  const hasPaceTarget = $derived(prescribedPace !== NO_TARGET_LABEL);
  const hasPowerTarget = $derived(prescribedPower !== NO_TARGET_LABEL);
  // #1139 FR2 — rate band shown beside the live rate as "r18–20".
  const prescribedRate = $derived(
    typeof segment.targetRateMin === 'number' && typeof segment.targetRateMax === 'number'
      ? formatRateBand(segment.targetRateMin, segment.targetRateMax)
      : NO_TARGET_LABEL,
  );
  const hasRateTarget = $derived(prescribedRate !== NO_TARGET_LABEL);
  // #1139 FR3 — on a rest segment, the HUD shows a rest countdown.
  const isRest = $derived(segment.type === 'rest');
  const restRemaining = $derived(
    typeof progress.restSecondsRemaining === 'number' ? progress.restSecondsRemaining : 0,
  );
</script>

<!-- Keep the explicit role verbatim from the pre-#542 component (AC2); a <section>
     with a label is implicitly a region, so Svelte flags it as redundant. -->
<!-- svelte-ignore a11y_no_redundant_roles -->
<section
  class="workout-block-panel{isDemo ? ' workout-block-panel--demo' : ''}"
  role="region"
  aria-label={`Workout block panel — ${isDemo ? 'Sample workout — ' : ''}${workout.name}`}
>
  {#if isDemo}
    <p class="workout-block-sample-prefix" data-testid="workout-block-sample-prefix">
      Sample workout
    </p>
  {/if}
  <ol class="workout-block-timeline" aria-label="Workout timeline">
    {#each segments as step, index (`${step.id}-${index}`)}
      <li
        class="workout-block-timeline-step{index === progress.currentSegmentIndex ? ' is-current' : ''}"
        aria-current={index === progress.currentSegmentIndex ? 'step' : undefined}
        style="flex-grow: {stepWeight(step)}; background-color: {intensityColor(step.intensity)};"
        title={`${segmentTitle(step)} — ${intensityLabel(step.intensity)}`}
      >
        <span class="workout-block-timeline-mark" aria-hidden="true">
          {intensityMark(step.intensity)}
        </span>
        <span class="sr-only">
          {`${segmentTitle(step)} — ${intensityLabel(step.intensity)}`}
        </span>
      </li>
    {/each}
  </ol>

  <div class="workout-block-body">
    <div class="workout-block-card{isDemo ? ' workout-block-card--demo' : ''}">
      <div class="workout-block-card-head">
        <span class="workout-block-zone" style="background-color: {intensityColor(segment.intensity)};">
          {intensityLabel(segment.intensity)}
        </span>
        <span class="workout-block-name">{segmentTitle(segment)}</span>
        <span class="workout-block-type">{segmentTypeLabel(segment.type)}</span>
      </div>
      <div class="workout-block-timing">
        <span>Elapsed {formatSeconds(progress.segmentElapsedTime)}</span>
        <span>{remainingDisplay}</span>
      </div>
      {#if deviceConnected && !finished}
        <p class="workout-block-compliance" role="status" data-compliance={compliance}>
          {complianceLabel(compliance, progress)}
        </p>
      {/if}
      {#if finished}
        <p class="workout-block-done">Workout complete</p>
      {/if}
    </div>

    <div class="workout-block-tile" data-metric="pace">
      <span class="workout-block-tile-label">Pace</span>
      <span class="workout-block-tile-prescribed">{prescribedPace}</span>
      <span
        class="workout-block-tile-actual"
        aria-live="polite"
        aria-atomic="true"
        data-has-target={hasPaceTarget}
      >
        {formatPaceValue(currentPaceSecondsPer500)}
      </span>
    </div>

    <div class="workout-block-tile" data-metric="power">
      <span class="workout-block-tile-label">Power</span>
      <span class="workout-block-tile-prescribed">{prescribedPower}</span>
      <span
        class="workout-block-tile-actual"
        aria-live="polite"
        aria-atomic="true"
        data-has-target={hasPowerTarget}
      >
        {formatPowerValue(currentPowerWatts)}
      </span>
    </div>

    {#if hasRateTarget}
      <div class="workout-block-tile" data-metric="rate">
        <span class="workout-block-tile-label">Rate</span>
        <span class="workout-block-tile-prescribed">{prescribedRate}</span>
        <span
          class="workout-block-tile-actual"
          aria-live="polite"
          aria-atomic="true"
          data-has-target={hasRateTarget}
        >
          {formatRateValue(currentRateSpm)}
        </span>
      </div>
    {/if}

    {#if isRest}
      <div
        class="workout-block-tile workout-block-tile--rest"
        data-metric="rest-countdown"
        aria-live="polite"
        aria-atomic="true"
      >
        <span class="workout-block-tile-label">Rest</span>
        <span class="workout-block-tile-prescribed">Drift</span>
        <span class="workout-block-tile-actual" data-has-target="true">
          {formatSeconds(Math.round(restRemaining))}
        </span>
      </div>
      <div class="workout-block-tile workout-block-tile--rest" data-metric="rest-hr">
        <span class="workout-block-tile-label">Heart rate</span>
        <span class="workout-block-tile-prescribed">Recover</span>
        <span class="workout-block-tile-actual" aria-live="polite" aria-atomic="true" data-has-target="false">
          {formatHeartRateValue(currentHeartRate)}
        </span>
      </div>
    {/if}
  </div>
</section>
