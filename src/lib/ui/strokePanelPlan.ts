// #1607 — what the live stroke panel draws, as plain strings and SVG paths.
// Pure, so the panel itself only lays them out (FR5).

import type { CurveBand, StrokeMetric, TrendPoint } from '../domain/strokeLog';
import { formatSplitTenths } from '../utils/formatters';

export interface MetricLabel {
  readonly label: string;
  /** Unit shown after the label; empty when the value carries it. */
  readonly unit: string;
}

export const METRIC_LABELS: Readonly<Record<StrokeMetric, MetricLabel>> = {
  split: { label: 'Split', unit: '/500m' },
  power: { label: 'Watts', unit: 'W' },
  spm: { label: 'Rate', unit: 'spm' },
  speed: { label: 'Speed', unit: 'm/s' },
  steadiness: { label: 'Steadiness', unit: '%' },
  peakForce: { label: 'Peak force', unit: 'N' },
  peakPosition: { label: 'Peak at', unit: '% drive' },
  driveLength: { label: 'Drive length', unit: 'm' },
  driveTime: { label: 'Drive time', unit: 's' },
  recoveryTime: { label: 'Recovery', unit: 's' },
  ratio: { label: 'Ratio', unit: 'drive:rec' },
  strokeDistance: { label: 'Dist/stroke', unit: 'm' },
  work: { label: 'Work', unit: 'J' },
};

/** One table cell. Null (the open stroke lacks it) is a dash. */
export function formatMetric(metric: StrokeMetric, value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '–';
  switch (metric) {
    case 'split':
      return formatSplitTenths(value);
    case 'power':
    case 'spm':
    case 'steadiness':
    case 'peakForce':
    case 'peakPosition':
    case 'work':
      return `${Math.round(value)}`;
    case 'speed':
    case 'driveLength':
    case 'driveTime':
    case 'recoveryTime':
      return value.toFixed(2);
    case 'ratio':
      return `1:${value.toFixed(1)}`;
    case 'strokeDistance':
      return value.toFixed(1);
  }
}

/** A split's time, m:ss.d. */
export const formatSplitTime = (seconds: number): string => formatSplitTenths(seconds);

const fmt = (n: number): string => (Math.round(n * 10) / 10).toString();

/** A polyline path through `ys`, spread evenly over the width, origin bottom-left. */
export function curvePath(ys: readonly number[], width: number, height: number, yMax: number): string {
  if (ys.length < 2 || yMax <= 0) return '';
  return ys
    .map((y, i) => {
      const x = (i / (ys.length - 1)) * width;
      const py = height - Math.max(0, Math.min(1, y / yMax)) * height;
      return `${i === 0 ? 'M' : 'L'}${fmt(x)} ${fmt(py)}`;
    })
    .join(' ');
}

/** The band as one closed area: along `hi`, back along `lo` (FR2). */
export function bandPath(band: CurveBand, width: number, height: number, yMax: number): string {
  const upper = curvePath(band.hi, width, height, yMax);
  if (!upper) return '';
  const lower = [...band.lo]
    .map((y, i) => ({ y, x: (i / (band.lo.length - 1)) * width }))
    .reverse()
    .map(({ x, y }) => `L${fmt(x)} ${fmt(height - Math.max(0, Math.min(1, y / yMax)) * height)}`)
    .join(' ');
  return `${upper} ${lower} Z`;
}

/** The Y cap for the curve view: the highest of what it draws, floor 1 N. */
export function curveYMax(...series: ReadonlyArray<readonly number[] | undefined>): number {
  let max = 1;
  for (const s of series) if (s) for (const v of s) if (v > max) max = v;
  return max * 1.05;
}

export interface Sparkline {
  readonly path: string;
  /** The target's line, when there is one inside the range. */
  readonly targetY: number | null;
  readonly min: number;
  readonly max: number;
}

/**
 * A sparkline over [from, to] seconds (FR3). Splits draw inverted — faster
 * (smaller) is higher — so every line reads "up is better".
 */
export function sparkline(
  points: readonly TrendPoint[],
  from: number,
  to: number,
  width: number,
  height: number,
  opts: { readonly invert?: boolean; readonly target?: number | null } = {},
): Sparkline | null {
  if (points.length === 0) return null;
  let min = Infinity;
  let max = -Infinity;
  for (const p of points) {
    if (p.v < min) min = p.v;
    if (p.v > max) max = p.v;
  }
  const target = opts.target ?? null;
  if (target !== null) {
    min = Math.min(min, target);
    max = Math.max(max, target);
  }
  const pad = max - min < 1e-6 ? 1 : (max - min) * 0.1;
  const lo = min - pad;
  const hi = max + pad;
  const span = Math.max(1e-6, to - from);
  const yOf = (v: number): number => {
    const share = (v - lo) / (hi - lo);
    return opts.invert ? share * height : height - share * height;
  };
  const path = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${fmt(((p.t - from) / span) * width)} ${fmt(yOf(p.v))}`)
    .join(' ');
  return { path, targetY: target === null ? null : yOf(target), min, max };
}
