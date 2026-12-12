<!--
  Technique breakdown in the post-row summary (#1137 FR4).

  One card per work interval (or "Whole row" on a free row): the mean force
  curve, the peak-position histogram, consistency, and up to three plain-
  language notes from fixed rules (`techniqueNotes.ts`). Rendered only when
  the row carries PM5 force curves, so an FTMS row's summary is unchanged.
  The curves also download as a JSON sidecar to the FIT file (FR5).
-->
<script lang="ts">
  import type { WorkoutSession } from '../types/index';
  import {
    forceCurveSidecar,
    techniqueByInterval,
    trailingIntensity,
  } from '../domain/forceCurveTechnique';
  import { drawForceCurvePanel } from './forceCurvePanelDraw';
  import { activityFileName, triggerBlobDownload } from '../utils/exporters';

  interface Props {
    session: WorkoutSession;
  }

  let { session }: Props = $props();

  const strokes = $derived(session.forceCurves ?? []);
  const intervals = $derived(
    techniqueByInterval(
      strokes,
      session.intervalBoundaries ?? [],
      trailingIntensity(session.workoutProgress),
    ),
  );

  /** Draw the interval's mean curve into its canvas once it mounts. */
  function meanCurve(canvas: HTMLCanvasElement, curve: readonly number[]) {
    const paint = (next: readonly number[]) => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const width = canvas.width;
      const height = canvas.height;
      drawForceCurvePanel(ctx, { current: next, previous: [], width, height });
    };
    paint(curve);
    return { update: paint };
  }

  const percent = (fraction: number): string => `${Math.round(fraction * 100)}%`;

  function histogramMax(bins: readonly number[]): number {
    return bins.reduce((m, b) => (b > m ? b : m), 0) || 1;
  }

  function handleDownload() {
    const sidecar = forceCurveSidecar(session.id, session.startTime, strokes);
    triggerBlobDownload(
      JSON.stringify(sidecar),
      'application/json',
      activityFileName(session, 'force-curves.json'),
    );
  }
</script>

{#if intervals.length > 0}
  <section class="technique-breakdown" data-testid="technique-breakdown" aria-labelledby="technique-breakdown-title">
    <h3 id="technique-breakdown-title">Technique</h3>
    {#each intervals as interval (interval.label)}
      <article class="technique-interval" data-testid="technique-interval">
        <header class="technique-interval-header">
          <span class="technique-interval-label">{interval.label}</span>
          <span class="technique-interval-strokes">{interval.strokeCount} strokes</span>
        </header>
        <canvas
          class="technique-mean-curve"
          width="240"
          height="80"
          use:meanCurve={interval.summary.meanCurve}
          role="img"
          aria-label="{interval.label}: mean force curve"
        ></canvas>
        <dl class="technique-metrics">
          <div>
            <dt>Peak at</dt>
            <dd data-testid="technique-peak-position">{percent(interval.meanPeakPosition)} of the drive</dd>
          </div>
          <div>
            <dt>Consistency</dt>
            <dd>±{Math.round(interval.summary.consistencyRms)} N</dd>
          </div>
        </dl>
        <div class="technique-histogram" role="img" aria-label="Where each stroke's peak fell, catch to finish">
          {#each interval.summary.peakPositionHistogram as count, bin (bin)}
            <span
              class="technique-histogram-bar"
              style:height="{Math.round((count / histogramMax(interval.summary.peakPositionHistogram)) * 100)}%"
              title="{bin * 10}–{bin * 10 + 10}%: {count}"
            ></span>
          {/each}
        </div>
        {#if interval.notes.length > 0}
          <ul class="technique-notes">
            {#each interval.notes as note (note)}
              <li>{note}</li>
            {/each}
          </ul>
        {:else}
          <p class="technique-notes-none">No technique flags on this interval.</p>
        {/if}
      </article>
    {/each}
    <button class="btn btn-session-force-curves" type="button" onclick={handleDownload}>
      ⤓ Force curves (.json)
    </button>
  </section>
{/if}

<style>
  .technique-breakdown {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    margin: 1rem 0;
  }
  .technique-breakdown h3 {
    margin: 0;
    font-size: 1rem;
  }
  .technique-interval {
    display: grid;
    gap: 0.5rem;
    padding: 0.75rem;
    border: 1px solid rgba(127, 212, 255, 0.25);
    border-radius: 8px;
    background: rgba(8, 14, 20, 0.35);
  }
  .technique-interval-header {
    display: flex;
    justify-content: space-between;
    font-size: 0.875rem;
  }
  .technique-interval-label {
    font-weight: 700;
  }
  .technique-mean-curve {
    width: 100%;
    max-width: 240px;
    height: 80px;
    background: rgba(8, 14, 20, 0.55);
    border-radius: 6px;
  }
  .technique-metrics {
    display: flex;
    gap: 1.5rem;
    margin: 0;
    font-size: 0.875rem;
  }
  .technique-metrics dt {
    font-size: 0.75rem;
    opacity: 0.75;
  }
  .technique-metrics dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
  }
  .technique-histogram {
    display: flex;
    align-items: flex-end;
    gap: 2px;
    height: 32px;
  }
  .technique-histogram-bar {
    flex: 1;
    min-height: 1px;
    background: #7fd4ff;
    border-radius: 2px 2px 0 0;
  }
  .technique-notes {
    margin: 0;
    padding-left: 1.1rem;
    font-size: 0.875rem;
  }
  .technique-notes-none {
    margin: 0;
    font-size: 0.8125rem;
    opacity: 0.75;
  }
</style>
