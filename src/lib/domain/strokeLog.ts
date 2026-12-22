// #1607 — the live stroke panel's numbers (FR1–FR3, FR5).
//
// A `StrokeLog` takes every normalised reading of a row and keeps:
//   - one sample per stroke, cut where the stroke count goes up (FR1);
//   - running sums, so the workout column is O(1) however long the row;
//   - the best stroke so far, by power or by peak force, and the workout's
//     mean force curve with a ±1 sd band (FR2);
//   - per-stroke trend points and the 500 m split crossings (FR3).
//
// A stroke stays "open" until the next one starts: the PM5 sends its
// mechanics (0x0035), then its power and work (0x0036), then its force
// curve (0x003D) in separate notifications, and the open stroke takes each
// as it lands. The panel shows the open stroke as "this stroke".
//
// Pure, framework-free. The panel only draws (FR5).

import { peakPosition, sampleAt } from './forceCurveMetrics';
import type { RowReading } from './rowReading';

/** The table's rows, in display order. */
export const STROKE_METRICS = [
  'split',
  'power',
  'spm',
  'speed',
  'steadiness',
  'peakForce',
  'peakPosition',
  'driveLength',
  'driveTime',
  'recoveryTime',
  'ratio',
  'strokeDistance',
  'work',
] as const;
export type StrokeMetric = (typeof STROKE_METRICS)[number];

/** A stroke's own values. Steadiness is not one: it is measured across strokes. */
export type StrokeValues = Partial<Record<Exclude<StrokeMetric, 'steadiness'>, number>>;

export interface StrokeSample {
  /** The stroke count this sample is for (session-relative). */
  readonly count: number;
  /** Seconds and metres into the row when the stroke began. */
  readonly t: number;
  readonly d: number;
  readonly values: StrokeValues;
  readonly hr?: number | undefined;
  readonly curve?: readonly number[] | undefined;
}

export interface StrokeTableRow {
  readonly metric: StrokeMetric;
  /** This (open) stroke; null when it lacks the value. */
  readonly stroke: number | null;
  /** Mean of the last {@link WINDOW_STROKES} strokes. */
  readonly last10: number | null;
  /** Mean of the whole row. */
  readonly workout: number | null;
}

export interface CurveBand {
  readonly mean: readonly number[];
  readonly lo: readonly number[];
  readonly hi: readonly number[];
  /** Strokes in the band. */
  readonly strokes: number;
}

export interface TrendPoint {
  readonly t: number;
  readonly v: number;
}

export type TrendMetric = 'split' | 'power' | 'spm' | 'hr';

export interface TrendSeries {
  /** Seconds into the row the series spans. */
  readonly from: number;
  readonly to: number;
  readonly series: Readonly<Record<TrendMetric, readonly TrendPoint[]>>;
}

export interface SplitMark {
  /** 1-based split number. */
  readonly index: number;
  /** How long the split took, in seconds (also its pace per 500 m). */
  readonly seconds: number;
}

export interface SplitsSoFar {
  readonly done: readonly SplitMark[];
  /** The split being rowed: metres into it and seconds so far. */
  readonly current: { readonly metres: number; readonly seconds: number } | null;
}

export type BestStrokeBy = 'power' | 'peakForce';

export const WINDOW_STROKES = 10;
export const SPLIT_METRES = 500;
/** Points every stored curve is resampled to for the band (odd, so the middle is sampled). */
export const CURVE_POINTS = 49;
/** The trends' short window (FR3: the last 2 minutes). */
export const TREND_WINDOW_S = 120;
export const TREND_MAX_POINTS = 120;

const positive = (n: number | undefined): number | undefined =>
  n !== undefined && Number.isFinite(n) && n > 0 ? n : undefined;

/** One reading's per-stroke values; a field the reading lacks stays absent (FR1). */
export function strokeValuesOf(reading: RowReading, curve?: readonly number[]): StrokeValues {
  const raw = reading.raw;
  const out: StrokeValues = {};
  const split = positive(reading.pace);
  if (split !== undefined) {
    out.split = split;
    out.speed = SPLIT_METRES / split;
  }
  const power = positive(reading.power);
  if (power !== undefined) out.power = power;
  const rate = positive(reading.spm);
  if (rate !== undefined) out.spm = rate;
  const peak = positive(raw.peakDriveForce);
  if (peak !== undefined) out.peakForce = peak;
  if (curve && curve.length >= 2) out.peakPosition = peakPosition(curve) * 100;
  const driveLength = positive(raw.driveLength);
  if (driveLength !== undefined) out.driveLength = driveLength;
  const driveTime = positive(raw.driveTime);
  if (driveTime !== undefined) out.driveTime = driveTime;
  const recovery = positive(raw.strokeRecoveryTime);
  if (recovery !== undefined) out.recoveryTime = recovery;
  if (driveTime !== undefined && recovery !== undefined) out.ratio = recovery / driveTime;
  const strokeDistance = positive(raw.strokeDistance);
  if (strokeDistance !== undefined) out.strokeDistance = strokeDistance;
  const work = positive(raw.workPerStroke);
  if (work !== undefined) out.work = work;
  return out;
}

/**
 * Steadiness of a run of boat speeds, 0..100: 100 less the coefficient of
 * variation in percent. Constant speed scores 100. Fewer than two speeds
 * have no variation to measure.
 */
export function steadinessOf(speeds: readonly number[]): number | null {
  if (speeds.length < 2) return null;
  let sum = 0;
  let sumSq = 0;
  for (const v of speeds) {
    sum += v;
    sumSq += v * v;
  }
  return steadinessFromSums(sum, sumSq, speeds.length);
}

function steadinessFromSums(sum: number, sumSq: number, n: number): number | null {
  if (n < 2 || sum <= 0) return null;
  const mean = sum / n;
  const variance = Math.max(0, sumSq / n - mean * mean);
  const cv = Math.sqrt(variance) / mean;
  return Math.max(0, Math.min(100, 100 * (1 - cv)));
}

/** A stroke's steadiness against the one before it: 100 less the change in speed, in percent. */
export function strokeSteadiness(speed: number | undefined, previous: number | undefined): number | null {
  if (speed === undefined || previous === undefined || previous <= 0) return null;
  return Math.max(0, Math.min(100, 100 * (1 - Math.abs(speed - previous) / previous)));
}

/**
 * Bucket a series into at most `maxPoints` equal-time buckets, each the mean
 * of its points (FR3). A series already short enough comes back unchanged.
 */
export function downsample(points: readonly TrendPoint[], maxPoints: number): TrendPoint[] {
  if (points.length <= maxPoints || maxPoints < 1) return [...points];
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return [];
  const span = last.t - first.t;
  if (span <= 0) return [{ t: first.t, v: points.reduce((a, p) => a + p.v, 0) / points.length }];
  const sums = new Array<number>(maxPoints).fill(0);
  const ts = new Array<number>(maxPoints).fill(0);
  const counts = new Array<number>(maxPoints).fill(0);
  for (const p of points) {
    const b = Math.min(maxPoints - 1, Math.floor(((p.t - first.t) / span) * maxPoints));
    sums[b] = (sums[b] ?? 0) + p.v;
    ts[b] = (ts[b] ?? 0) + p.t;
    counts[b] = (counts[b] ?? 0) + 1;
  }
  const out: TrendPoint[] = [];
  for (let b = 0; b < maxPoints; b++) {
    const n = counts[b] ?? 0;
    if (n > 0) out.push({ t: (ts[b] ?? 0) / n, v: (sums[b] ?? 0) / n });
  }
  return out;
}

interface Acc {
  sum: number;
  n: number;
}

export class StrokeLog {
  #strokes: StrokeSample[] = [];
  #open: StrokeSample | null = null;
  /** The device's own count when the open stroke began (it restarts each PM5 interval). */
  #openRaw: number | undefined;
  #sums = new Map<StrokeMetric, Acc>();
  #speedSum = 0;
  #speedSumSq = 0;
  #speedN = 0;
  #best: Record<BestStrokeBy, StrokeSample | null> = { power: null, peakForce: null };
  #bandSum = new Array<number>(CURVE_POINTS).fill(0);
  #bandSumSq = new Array<number>(CURVE_POINTS).fill(0);
  #bandN = 0;
  #lastCommittedCurve: readonly number[] | undefined;
  #splitTimes: number[] = [];
  #lastT: number | null = null;
  #lastD: number | null = null;
  #version = 0;

  /** Bumps whenever anything the panel draws changes. */
  get version(): number {
    return this.#version;
  }

  /** Every stroke, the open one last. */
  strokes(): readonly StrokeSample[] {
    return this.#open ? [...this.#strokes, this.#open] : this.#strokes;
  }

  /** Feed one reading. Returns true when the stroke data changed. */
  push(reading: RowReading): boolean {
    const t: number = reading.t;
    const d: number = reading.d;
    const splitsMoved = this.#trackSplits(t, d);
    const count = reading.strokes;
    let changed = splitsMoved;
    if (count !== undefined && count > 0) {
      const open = this.#open;
      if (open === null || count > open.count) {
        if (open) this.#commit(open);
        this.#open = this.#sampleOf(reading, count, t, d, undefined);
        this.#openRaw = reading.raw.strokeCount;
        changed = true;
      } else if (count === open.count && reading.raw.strokeCount === this.#openRaw) {
        // A frame whose device count moved without a new stroke (the PM5
        // zeroes it at an interval change) belongs to no stroke: skip it.
        const next = this.#sampleOf(reading, count, open.t, open.d, open.curve);
        if (!sameSample(open, next)) {
          this.#open = next;
          changed = true;
        }
      }
    }
    if (changed) this.#version++;
    return changed;
  }

  #sampleOf(
    reading: RowReading,
    count: number,
    t: number,
    d: number,
    keptCurve: readonly number[] | undefined,
  ): StrokeSample {
    // A curve that is still the last committed stroke's has not arrived for
    // this one yet: the PM5 frame repeats it until the next 0x003D.
    const incoming = reading.raw.forceCurve;
    const curve =
      incoming && incoming.length >= 2 && incoming !== this.#lastCommittedCurve ? incoming : keptCurve;
    return {
      count,
      t,
      d,
      values: strokeValuesOf(reading, curve),
      ...(reading.hr !== undefined && reading.hr > 0 ? { hr: reading.hr } : {}),
      ...(curve ? { curve } : {}),
    };
  }

  #commit(sample: StrokeSample): void {
    this.#strokes.push(sample);
    for (const [key, value] of Object.entries(sample.values)) {
      const metric = STROKE_METRICS.find((m) => m === key);
      if (metric === undefined || value === undefined) continue;
      const acc = this.#sums.get(metric) ?? { sum: 0, n: 0 };
      acc.sum += value;
      acc.n += 1;
      this.#sums.set(metric, acc);
    }
    const speed = sample.values.speed;
    if (speed !== undefined) {
      this.#speedSum += speed;
      this.#speedSumSq += speed * speed;
      this.#speedN += 1;
    }
    if (sample.curve) {
      this.#lastCommittedCurve = sample.curve;
      for (let i = 0; i < CURVE_POINTS; i++) {
        const v = sampleAt(sample.curve, i / (CURVE_POINTS - 1));
        this.#bandSum[i] = (this.#bandSum[i] ?? 0) + v;
        this.#bandSumSq[i] = (this.#bandSumSq[i] ?? 0) + v * v;
      }
      this.#bandN += 1;
    }
    this.#best.power = betterOf(this.#best.power, sample, 'power');
    this.#best.peakForce = betterOf(this.#best.peakForce, sample, 'peakForce');
  }

  #trackSplits(t: number, d: number): boolean {
    const lastT = this.#lastT;
    const lastD = this.#lastD;
    this.#lastT = t;
    this.#lastD = d;
    if (lastT === null || lastD === null || d <= lastD) return false;
    let moved = false;
    let boundary = (this.#splitTimes.length + 1) * SPLIT_METRES;
    while (d >= boundary) {
      const share = boundary <= lastD ? 0 : (boundary - lastD) / (d - lastD);
      this.#splitTimes.push(lastT + share * (t - lastT));
      boundary += SPLIT_METRES;
      moved = true;
    }
    return moved;
  }

  /** FR1 — the stroke table, only the metrics this row's source sends. */
  table(): StrokeTableRow[] {
    const all = this.strokes();
    const open = this.#open;
    if (!open) return [];
    const window = all.slice(-WINDOW_STROKES);
    const seen = new Set<StrokeMetric>();
    for (const s of all) for (const key of Object.keys(s.values)) {
      const metric = STROKE_METRICS.find((m) => m === key);
      if (metric) seen.add(metric);
    }
    const rows: StrokeTableRow[] = [];
    for (const metric of STROKE_METRICS) {
      if (metric === 'steadiness') {
        if (!seen.has('speed') || all.length < 2) continue;
        rows.push(this.#steadinessRow(all, window, open));
        continue;
      }
      if (!seen.has(metric)) continue;
      const acc = this.#sums.get(metric) ?? { sum: 0, n: 0 };
      const own = open.values[metric];
      const n = acc.n + (own !== undefined ? 1 : 0);
      rows.push({
        metric,
        stroke: own ?? null,
        last10: meanOf(window.map((s) => s.values[metric])),
        workout: n > 0 ? (acc.sum + (own ?? 0)) / n : null,
      });
    }
    return rows;
  }

  #steadinessRow(
    all: readonly StrokeSample[],
    window: readonly StrokeSample[],
    open: StrokeSample,
  ): StrokeTableRow {
    const previous = all.length >= 2 ? all[all.length - 2]?.values.speed : undefined;
    const own = open.values.speed;
    const windowSpeeds = window.flatMap((s) => (s.values.speed !== undefined ? [s.values.speed] : []));
    const sum = this.#speedSum + (own ?? 0);
    const sumSq = this.#speedSumSq + (own !== undefined ? own * own : 0);
    const n = this.#speedN + (own !== undefined ? 1 : 0);
    return {
      metric: 'steadiness',
      stroke: strokeSteadiness(own, previous),
      last10: steadinessOf(windowSpeeds),
      workout: steadinessFromSums(sum, sumSq, n),
    };
  }

  /** FR2 — the best stroke with a curve so far, by power or by peak force. */
  bestStroke(by: BestStrokeBy): StrokeSample | null {
    const open = this.#open;
    return open ? betterOf(this.#best[by], open, by) : this.#best[by];
  }

  /** FR2 — the workout's mean curve and a ±1 sd band, over finished strokes. */
  curveBand(): CurveBand | null {
    const n = this.#bandN;
    if (n === 0) return null;
    const mean: number[] = [];
    const lo: number[] = [];
    const hi: number[] = [];
    for (let i = 0; i < CURVE_POINTS; i++) {
      const m = (this.#bandSum[i] ?? 0) / n;
      const sd = Math.sqrt(Math.max(0, (this.#bandSumSq[i] ?? 0) / n - m * m));
      mean.push(m);
      lo.push(Math.max(0, m - sd));
      hi.push(m + sd);
    }
    return { mean, lo, hi, strokes: n };
  }

  /** FR3 — per-stroke trend series over the last `windowS` seconds, or the whole row (null). */
  trend(windowS: number | null, maxPoints = TREND_MAX_POINTS): TrendSeries {
    const all = this.strokes();
    const to = this.#lastT ?? all[all.length - 1]?.t ?? 0;
    const from = windowS === null ? 0 : Math.max(0, to - windowS);
    const pick = (value: (s: StrokeSample) => number | undefined): TrendPoint[] =>
      downsample(
        all.flatMap((s) => {
          const v = value(s);
          return s.t >= from && v !== undefined ? [{ t: s.t, v }] : [];
        }),
        maxPoints,
      );
    return {
      from,
      to,
      series: {
        split: pick((s) => s.values.split),
        power: pick((s) => s.values.power),
        spm: pick((s) => s.values.spm),
        hr: pick((s) => s.hr),
      },
    };
  }

  /** FR3 — the 500 m splits so far, and the one being rowed. */
  splits(): SplitsSoFar {
    const done: SplitMark[] = [];
    let previous = 0;
    this.#splitTimes.forEach((at, i) => {
      done.push({ index: i + 1, seconds: at - previous });
      previous = at;
    });
    const t = this.#lastT;
    const d = this.#lastD;
    const current =
      t === null || d === null
        ? null
        : { metres: d - this.#splitTimes.length * SPLIT_METRES, seconds: t - previous };
    return { done, current };
  }
}

function meanOf(values: readonly (number | undefined)[]): number | null {
  let sum = 0;
  let n = 0;
  for (const v of values) {
    if (v === undefined) continue;
    sum += v;
    n += 1;
  }
  return n > 0 ? sum / n : null;
}

function betterOf(best: StrokeSample | null, candidate: StrokeSample, by: BestStrokeBy): StrokeSample | null {
  if (!candidate.curve) return best;
  const value = candidate.values[by];
  if (value === undefined) return best;
  if (best === null) return candidate;
  return value > (best.values[by] ?? 0) ? candidate : best;
}

function sameSample(a: StrokeSample, b: StrokeSample): boolean {
  if (a.curve !== b.curve || a.hr !== b.hr) return false;
  const ka = Object.keys(a.values);
  const kb = Object.keys(b.values);
  if (ka.length !== kb.length) return false;
  for (const metric of STROKE_METRICS) {
    if (metric === 'steadiness') continue;
    if (a.values[metric] !== b.values[metric]) return false;
  }
  return true;
}
