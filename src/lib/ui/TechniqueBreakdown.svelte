<!--
  Force analysis in the post-row summary (#1137 FR4, #1109 FR3).

  #1109 D3 (maintainer 12-12): a "Force analysis" accordion that starts collapsed
  and remembers whether it was last opened (`forceAnalysisOpenStore`). Each
  card adds the curve-shape measures with Kleshnev's target bands. A PM5 row
  that got no curve at all shows "force curve unavailable on this firmware"
  (AC8); an FTMS row still renders nothing (AC5).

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
  import { KLESHNEV_TARGETS } from '../domain/forceCurveMetrics';
  import { forceAnalysisOpenStore } from '../adapters/forceCurveCapturePreferenceStore';
  import { activityFileName, triggerBlobDownload } from '../utils/exporters';

  interface Props {
    session: WorkoutSession;
  }

  let { session }: Props = $props();

  const strokes = $derived(session.forceCurves ?? []);
  const unavailable = $derived(session.rowerType === 'pm5' && strokes.length === 0);
  let open = $state(forceAnalysisOpenStore.get());
  function toggle() {
    open = !open;
    forceAnalysisOpenStore.set(open);
  }

  type Band = 'in' | 'out' | 'late';
  interface ShapeRow {
    readonly label: string;
    readonly value: string;
    readonly target: string;
    readonly band: Band;
    readonly testId: string;
  }
  const inRange = (v: number, min: number, max: number): Band => (v >= min && v <= max ? 'in' : 'out');
  function shapeRows(shape: NonNullable<(typeof intervals)[number]['shape']>): ShapeRow[] {
    const t = KLESHNEV_TARGETS;
    const cm = shape.peakPositionMetres !== undefined ? ` (${Math.round(shape.peakPositionMetres * 100)} cm)` : '';
    return [
      {
        label: 'Peak position',
        value: `${percent(shape.peakPosition)}${cm}`,
        target: `≤ ${percent(t.peakPosition.max)}`,
        band: shape.peakPosition > t.peakPosition.late ? 'late' : shape.peakPosition <= t.peakPosition.max ? 'in' : 'out',
        testId: 'shape-peak-position',
      },
      {
        label: 'Catch gradient',
        value: percent(shape.catchGradient),
        target: `≤ ${percent(t.catchGradient.max)}`,
        band: shape.catchGradient <= t.catchGradient.max ? 'in' : 'out',
        testId: 'shape-catch-gradient',
      },
      {
        label: 'Finish plateau',
        value: percent(shape.finishPlateau),
        target: `${percent(t.finishPlateau.min)}–${percent(t.finishPlateau.max)}`,
        band: inRange(shape.finishPlateau, t.finishPlateau.min, t.finishPlateau.max),
        testId: 'shape-finish-plateau',
      },
      {
        label: 'Rectangle index',
        value: percent(shape.rectangleIndex),
        target: `${percent(t.rectangleIndex.min)}–${percent(t.rectangleIndex.max)}`,
        band: inRange(shape.rectangleIndex, t.rectangleIndex.min, t.rectangleIndex.max),
        testId: 'shape-rectangle-index',
      },
    ];
  }
  const BAND_TEXT: Record<Band, string> = { in: 'on target', out: 'off target', late: 'late' };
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

{#if intervals.length > 0 || unavailable}
  <section class="technique-breakdown" data-testid="technique-breakdown" aria-labelledby="technique-breakdown-title">
    <h3 id="technique-breakdown-title">
      <button
        class="technique-toggle"
        type="button"
        aria-expanded={open}
        aria-controls="technique-breakdown-body"
        data-testid="force-analysis-toggle"
        onclick={toggle}
      >
        <span aria-hidden="true">{open ? '▾' : '▸'}</span> Force analysis
      </button>
    </h3>
    {#if open}
      <div id="technique-breakdown-body" class="technique-breakdown-body">
        {#if unavailable}
          <p class="technique-unavailable" data-testid="force-curve-unavailable">
            Force curve unavailable on this firmware: the PM5 sent no force curve during this row.
          </p>
        {:else}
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
              {#if interval.shape}
                <table class="technique-shape" data-testid="technique-shape">
                  <caption>Curve shape against Kleshnev's targets</caption>
                  <tbody>
                    {#each shapeRows(interval.shape) as row (row.label)}
                      <tr class="technique-shape-{row.band}">
                        <th scope="row">{row.label}</th>
                        <td data-testid={row.testId}>{row.value}</td>
                        <td class="technique-shape-target">target {row.target}</td>
                        <td class="technique-shape-band">{BAND_TEXT[row.band]}</td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              {/if}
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
        {/if}
      </div>
    {/if}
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
  .technique-toggle {
    all: unset;
    cursor: pointer;
    font-weight: 700;
  }
  .technique-toggle:focus-visible {
    outline: 2px solid #7fd4ff;
    outline-offset: 2px;
  }
  .technique-breakdown-body {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .technique-unavailable {
    margin: 0;
    font-size: 0.875rem;
    opacity: 0.85;
  }
  .technique-shape {
    border-collapse: collapse;
    font-size: 0.8125rem;
  }
  .technique-shape caption {
    text-align: left;
    font-size: 0.75rem;
    opacity: 0.75;
    padding-bottom: 0.25rem;
  }
  .technique-shape th,
  .technique-shape td {
    padding: 0.125rem 0.75rem 0.125rem 0;
    text-align: left;
    font-weight: 400;
    font-variant-numeric: tabular-nums;
  }
  .technique-shape-target {
    opacity: 0.7;
  }
  /* The summary modal is light (--surface-primary): keep band text dark
     enough to read on it (#1109 laptop check). */
  .technique-shape-in .technique-shape-band {
    color: var(--color-success, #226622);
    font-weight: 600;
  }
  .technique-shape-out .technique-shape-band,
  .technique-shape-late .technique-shape-band {
    color: #8a4b00;
    font-weight: 600;
  }
  .technique-interval {
    display: grid;
    gap: 0.5rem;
    padding: 0.75rem;
    border: 1px solid var(--border-color, #e2e8f0);
    border-radius: 8px;
    background: var(--surface-secondary, #f0f4f8);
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
