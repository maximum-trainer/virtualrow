<!--
  The live stroke panel (#1607). Two tabs:
    Stroke - the force curve with the best stroke dashed and the workout's
             mean band (FR2), and the table: this stroke, the last 10, the
             workout (FR1);
    Trends - split (with its target), watts, rate and heart rate over the
             last 2 minutes or the whole row, and the 500 m splits (FR3).
  The numbers come from the ride's `StrokeLog`; this only draws (FR5).
  `version` changes when the log does, which is what re-reads it.

  #1631 — the panel is the one place a rower reads their numbers: it is open
  for the whole row (no close), the HUD's headline numbers sit above the tabs
  (`headline`), and on a phone the tabs fold away under a handle (D4).
-->
<script lang="ts">
  import type { StrokeLog, TrendMetric } from '../domain/strokeLog';
  import { TREND_WINDOW_S } from '../domain/strokeLog';
  import {
    METRIC_LABELS,
    bandPath,
    curvePath,
    curveYMax,
    formatMetric,
    formatSplitTime,
    sparkline,
  } from './strokePanelPlan';
  import { strokePanelPreferenceStore, type StrokePanelPrefs } from '../adapters/strokePanelPreferenceStore';
  import { formatSplitTenths } from '../utils/formatters';
  import type { Snippet } from 'svelte';

  interface Props {
    log: StrokeLog;
    version: number;
    /** The current segment's target split, for the trends' line; null without one. */
    splitTarget?: number | null;
    /** #1631 FR2 — the headline numbers, above the tabs whichever is open. */
    headline?: Snippet | undefined;
    /**
     * #1631 FR7 — the device's latest curve, drawn when the log has none yet
     * (the separate force-curve panel no longer shows beside the overlay).
     */
    liveCurve?: readonly number[] | null;
  }

  let { log, version, splitTarget = null, headline, liveCurve = null }: Props = $props();

  let prefs = $state<StrokePanelPrefs>(strokePanelPreferenceStore.get());
  $effect(() => strokePanelPreferenceStore.subscribe((next) => (prefs = next)));

  const CURVE_W = 280;
  const CURVE_H = 90;
  const SPARK_W = 200;
  const SPARK_H = 34;

  const view = $derived.by(() => {
    void version;
    const strokes = log.strokes();
    const open = strokes[strokes.length - 1];
    const best = log.bestStroke(prefs.bestBy);
    const band = log.curveBand();
    const latest = open?.curve ?? (liveCurve && liveCurve.length > 1 ? liveCurve : undefined);
    const yMax = curveYMax(latest, best?.curve, band?.hi);
    return {
      rows: log.table(),
      hasStrokes: strokes.length > 0,
      curve: latest || best || band
        ? {
            band: band ? bandPath(band, CURVE_W, CURVE_H, yMax) : '',
            best: best?.curve ? curvePath(best.curve, CURVE_W, CURVE_H, yMax) : '',
            latest: latest ? curvePath(latest, CURVE_W, CURVE_H, yMax) : '',
          }
        : null,
      trend: log.trend(prefs.window === 'recent' ? TREND_WINDOW_S : null),
      splits: log.splits(),
    };
  });

  const TREND_ROWS: ReadonlyArray<{ metric: TrendMetric; label: string; format: (v: number) => string }> = [
    { metric: 'split', label: 'Split', format: (v) => formatSplitTenths(v) },
    { metric: 'power', label: 'Watts', format: (v) => `${Math.round(v)}` },
    { metric: 'spm', label: 'Rate', format: (v) => `${Math.round(v)}` },
    { metric: 'hr', label: 'Heart rate', format: (v) => `${Math.round(v)}` },
  ];

  const sparks = $derived(
    TREND_ROWS.flatMap((row) => {
      const points = view.trend.series[row.metric];
      const line = sparkline(points, view.trend.from, view.trend.to, SPARK_W, SPARK_H, {
        invert: row.metric === 'split',
        target: row.metric === 'split' ? splitTarget : null,
      });
      const last = points[points.length - 1];
      return line && last ? [{ ...row, line, latest: row.format(last.v) }] : [];
    }),
  );

  const setTab = (tab: StrokePanelPrefs['tab']) => strokePanelPreferenceStore.set({ tab });
</script>

<section class="stroke-panel" data-testid="stroke-panel" data-collapsed={prefs.collapsed} aria-label="Stroke panel">
  {#if headline}
    {@render headline()}
  {/if}
  <header class="stroke-panel-head">
    <div class="stroke-panel-tabs" role="tablist">
      <button type="button" role="tab" aria-selected={prefs.tab === 'stroke'} data-testid="stroke-panel-tab-stroke" onclick={() => setTab('stroke')}>Stroke</button>
      <button type="button" role="tab" aria-selected={prefs.tab === 'trends'} data-testid="stroke-panel-tab-trends" onclick={() => setTab('trends')}>Trends</button>
    </div>
    <!-- #1631 D4 — a phone's sheet keeps the headline and folds the tabs away. Hidden on wider screens. -->
    <button
      type="button"
      class="stroke-panel-handle"
      data-testid="stroke-panel-handle"
      aria-expanded={!prefs.collapsed}
      aria-label={prefs.collapsed ? 'Show the stroke table and trends' : 'Hide the stroke table and trends'}
      onclick={() => strokePanelPreferenceStore.set({ collapsed: !prefs.collapsed })}
    ><span aria-hidden="true">{prefs.collapsed ? '▴' : '▾'}</span></button>
  </header>

  <div class="stroke-panel-body">
  {#if !view.hasStrokes && !(prefs.tab === 'stroke' && view.curve)}
    <p class="stroke-panel-empty">Row a stroke to fill the panel.</p>
  {:else if prefs.tab === 'stroke'}
    <div role="tabpanel" aria-label="Stroke">
      {#if view.curve}
        <figure class="stroke-panel-curve" data-testid="stroke-panel-curve">
          <svg viewBox="0 0 {CURVE_W} {CURVE_H}" preserveAspectRatio="none" aria-hidden="true">
            {#if view.curve.band}<path class="curve-band" d={view.curve.band} />{/if}
            {#if view.curve.best}<path class="curve-best" d={view.curve.best} data-testid="stroke-panel-best" />{/if}
            {#if view.curve.latest}<path class="curve-latest" d={view.curve.latest} />{/if}
          </svg>
          <figcaption>
            <span class="key key-latest">This stroke</span>
            <span class="key key-best">Best by
              <button
                type="button"
                class="stroke-panel-best-by"
                data-testid="stroke-panel-best-by"
                onclick={() => strokePanelPreferenceStore.set({ bestBy: prefs.bestBy === 'power' ? 'peakForce' : 'power' })}
              >{prefs.bestBy === 'power' ? 'watts' : 'peak force'}</button></span>
            <span class="key key-band">Workout mean</span>
          </figcaption>
        </figure>
      {/if}
      {#if !view.hasStrokes}
        <p class="stroke-panel-empty">Row a stroke to fill the panel.</p>
      {:else}
      <table class="stroke-panel-table" data-testid="stroke-panel-table">
        <thead>
          <tr><th scope="col"></th><th scope="col">Stroke</th><th scope="col">Last 10</th><th scope="col">Workout</th></tr>
        </thead>
        <tbody>
          {#each view.rows as row (row.metric)}
            <tr data-metric={row.metric}>
              <th scope="row">{METRIC_LABELS[row.metric].label} <span class="unit">{METRIC_LABELS[row.metric].unit}</span></th>
              <td>{formatMetric(row.metric, row.stroke)}</td>
              <td>{formatMetric(row.metric, row.last10)}</td>
              <td>{formatMetric(row.metric, row.workout)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
      {/if}
    </div>
  {:else}
    <div role="tabpanel" aria-label="Trends" data-testid="stroke-panel-trends">
      <div class="stroke-panel-window" role="group" aria-label="Trend window">
        <button type="button" aria-pressed={prefs.window === 'recent'} onclick={() => strokePanelPreferenceStore.set({ window: 'recent' })}>2 min</button>
        <button type="button" aria-pressed={prefs.window === 'all'} onclick={() => strokePanelPreferenceStore.set({ window: 'all' })}>Whole row</button>
      </div>
      {#each sparks as spark (spark.metric)}
        <div class="stroke-panel-spark" data-metric={spark.metric}>
          <span class="spark-label">{spark.label}</span>
          <svg viewBox="0 0 {SPARK_W} {SPARK_H}" preserveAspectRatio="none" aria-hidden="true">
            {#if spark.line.targetY !== null}
              <line class="spark-target" x1="0" x2={SPARK_W} y1={spark.line.targetY} y2={spark.line.targetY} data-testid="stroke-panel-target" />
            {/if}
            <path class="spark-line" d={spark.line.path} />
          </svg>
          <span class="spark-value">{spark.latest}</span>
        </div>
      {/each}
      {#if view.splits.done.length > 0 || view.splits.current}
        <table class="stroke-panel-splits" data-testid="stroke-panel-splits">
          <thead><tr><th scope="col">500 m</th><th scope="col">Time</th></tr></thead>
          <tbody>
            {#each view.splits.done as split (split.index)}
              <tr><th scope="row">{split.index}</th><td>{formatSplitTime(split.seconds)}</td></tr>
            {/each}
            {#if view.splits.current && view.splits.current.metres > 0}
              <tr class="split-current">
                <th scope="row">{view.splits.done.length + 1}</th>
                <td>{Math.round(view.splits.current.metres)} m so far</td>
              </tr>
            {/if}
          </tbody>
        </table>
      {/if}
    </div>
  {/if}
  </div>
</section>

<style>
  .stroke-panel {
    color: #e6f1f8;
    background: rgba(8, 14, 20, 0.82);
    border: 1px solid rgba(127, 212, 255, 0.3);
    border-radius: 8px;
    padding: 6px 8px 8px;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    box-sizing: border-box;
    overflow-y: auto;
    max-height: 100%;
    position: relative;
  }
  @media (max-width: 599px) {
    /* A sheet up from the bottom edge on a portrait phone (FR4; #1751 moved
       a landscape phone's to a card on the left edge). */
    .stroke-panel {
      border-radius: 12px 12px 0 0;
      background: rgb(8, 14, 20);
    }
  }
  .stroke-panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    margin-bottom: 4px;
  }
  .stroke-panel-tabs {
    display: flex;
    gap: 2px;
  }
  .stroke-panel button {
    font: inherit;
    color: inherit;
    background: transparent;
    border: 1px solid rgba(255, 255, 255, 0.2);
    border-radius: 999px;
    padding: 4px 12px;
    /* #1631 — always up now, so its controls keep the 44px touch floor. */
    min-height: 44px;
    min-width: 44px;
    cursor: pointer;
  }
  .stroke-panel button[aria-selected='true'],
  .stroke-panel button[aria-pressed='true'] {
    background: rgba(127, 212, 255, 0.25);
    border-color: rgba(127, 212, 255, 0.6);
  }
  .stroke-panel .stroke-panel-handle {
    display: none;
    min-width: 44px;
    min-height: 44px;
    padding: 0;
    font-size: 16px;
  }
  @media (max-width: 599px), (max-height: 560px) and (orientation: landscape), (min-width: 2400px), (min-width: 1800px) and (min-aspect-ratio: 2/1) {
    /* #1631 D4 — folded: the headline alone, so the boat keeps the stage.
       #1751 D1 (b) — a widescreen's compact number row folds the same way. */
    .stroke-panel .stroke-panel-handle {
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .stroke-panel[data-collapsed='true'] .stroke-panel-tabs,
    .stroke-panel[data-collapsed='true'] .stroke-panel-body {
      display: none;
    }
    .stroke-panel[data-collapsed='true'] .stroke-panel-head {
      position: absolute;
      top: 2px;
      right: 4px;
      margin: 0;
    }
  }
  .stroke-panel .stroke-panel-best-by {
    min-height: 0;
    padding: 0 6px;
  }
  .stroke-panel-empty {
    margin: 8px 0;
    opacity: 0.8;
  }
  .stroke-panel-curve {
    margin: 0 0 6px;
  }
  .stroke-panel-curve svg {
    width: 100%;
    height: 90px;
    display: block;
  }
  .curve-band {
    fill: rgba(255, 255, 255, 0.16);
    stroke: none;
  }
  .curve-best {
    fill: none;
    stroke: #fde68a;
    stroke-width: 1.5;
    stroke-dasharray: 5 4;
    vector-effect: non-scaling-stroke;
  }
  .curve-latest {
    fill: none;
    stroke: #7fd4ff;
    stroke-width: 2;
    vector-effect: non-scaling-stroke;
  }
  figcaption {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 10px;
    font-size: 12px;
    opacity: 0.9;
  }
  .key::before {
    content: '';
    display: inline-block;
    width: 14px;
    height: 0;
    margin-right: 4px;
    vertical-align: middle;
    border-top: 2px solid #7fd4ff;
  }
  .key-best::before {
    border-top: 2px dashed #fde68a;
  }
  .key-band::before {
    height: 8px;
    border: none;
    background: rgba(255, 255, 255, 0.25);
  }
  table {
    width: 100%;
    border-collapse: collapse;
  }
  th,
  td {
    padding: 2px 4px;
    text-align: right;
    white-space: nowrap;
  }
  th[scope='row'] {
    text-align: left;
    font-weight: 500;
  }
  thead th {
    font-weight: 500;
    opacity: 0.75;
  }
  .unit {
    /* The #1251 12px HUD floor: the panel is always up now (#1631). */
    opacity: 0.75;
    font-size: 12px;
  }
  .stroke-panel-window {
    display: flex;
    gap: 4px;
    margin-bottom: 6px;
  }
  .stroke-panel-spark {
    display: grid;
    grid-template-columns: 64px 1fr 48px;
    align-items: center;
    gap: 6px;
    margin-bottom: 4px;
  }
  .stroke-panel-spark svg {
    width: 100%;
    height: 34px;
  }
  .spark-line {
    fill: none;
    stroke: #7fd4ff;
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
  }
  .spark-target {
    stroke: #bbf7d0;
    stroke-width: 1;
    stroke-dasharray: 3 3;
    vector-effect: non-scaling-stroke;
  }
  .spark-value {
    text-align: right;
  }
  .stroke-panel-splits {
    margin-top: 6px;
  }
  .split-current {
    opacity: 0.75;
  }
</style>
