// #1762 FR2/FR3 — functional threshold power (FTP) estimated from one row.
//
// FTP is the power a rower could hold for about an hour. Two methods:
//
//   best20   — the row holds a continuous 20-minute work stretch: FTP is
//              95 % of its best 20-minute mean power (the standard field
//              estimate, Allen & Coggan, "Training and Racing with a Power
//              Meter"; the same rule intervals.icu uses for a 20-minute test).
//   paulsLaw — a shorter row: its longest continuous stretch is extrapolated
//              to one hour with Paul's Law (pace slows 5 s / 500 m for each
//              doubling of distance), converting between pace and watts with
//              Concept2's formula W = 2.80 / (pace / 500)^3.
//
// Confidence (D4): `reliable` for a 20-minute window unless heart rate shows
// an easy effort; an extrapolation is always `rough`.
//
// Pure, framework-free, strict-ready.

import type { IntervalBoundary } from '../types/index';
import { computeWorkAverages } from './workoutWorkAverages';

/** One second of the row: the fields the estimator reads from `ActivitySample`. */
export interface FtpSample {
  readonly t: number;
  readonly power?: number | undefined;
  readonly heartRate?: number | undefined;
}

/** A stretch of the row that does not count as work (a rest interval). */
export interface RestWindow {
  readonly start: number;
  readonly end: number;
}

export type FtpMethod = 'best20' | 'paulsLaw';
export type FtpConfidence = 'reliable' | 'rough';

export interface FtpEstimate {
  /** FTP in whole watts. */
  readonly ftpWatts: number;
  /** The /500 m pace that FTP corresponds to, seconds. */
  readonly pacePer500: number;
  readonly method: FtpMethod;
  /** Length of the window the estimate came from, seconds. */
  readonly windowSeconds: number;
  /** Mean power over that window, watts. */
  readonly windowWatts: number;
  readonly confidence: FtpConfidence;
}

export type FtpNotEstimable = { readonly reason: 'no-power' | 'too-short' };
export type FtpResult = FtpEstimate | FtpNotEstimable;

export interface FtpInput {
  readonly samples: readonly FtpSample[];
  readonly rest?: readonly RestWindow[] | undefined;
  /** The rower's maximum heart rate, when known: drives the easy-effort check. */
  readonly maxHr?: number | null | undefined;
}

/** A 20-minute window, the standard FTP field test. */
export const BEST20_SECONDS = 1200;
/** 95 % of the 20-minute power. */
export const BEST20_FACTOR = 0.95;
/** The shortest stretch worth extrapolating to an hour. */
export const MIN_WINDOW_SECONDS = 180;
/** Paul's Law: seconds per 500 m slower for each doubling of distance. */
export const PAULS_LAW_SECONDS_PER_DOUBLING = 5;
/** Mean heart rate under this share of max HR marks the row as an easy effort. */
export const EASY_EFFORT_HR_SHARE = 0.8;

const HOUR_SECONDS = 3600;
/** A gap longer than this (a pause) ends a continuous stretch. */
const MAX_GAP_SECONDS = 2;
/** Seconds a missing power reading is carried over (the hole between strokes). */
const MAX_POWER_HOLE_SECONDS = 5;

interface PowerSecond {
  readonly t: number;
  readonly power: number;
  readonly heartRate?: number | undefined;
}

/** Concept2: the /500 m pace in seconds for a power in watts. */
export const paceFromPower = (watts: number): number | undefined =>
  Number.isFinite(watts) && watts > 0 ? 500 / Math.cbrt(watts / 2.8) : undefined;

const powerFromPaceExact = (pace: number): number => 2.8 / (pace / 500) ** 3;

const inRest = (t: number, rest: readonly RestWindow[]): boolean => rest.some((w) => t >= w.start && t < w.end);

/**
 * The row's continuous work stretches, one entry per second with power.
 * A pause or a rest window ends a stretch; a reading without power inside a
 * short hole carries the last power forward.
 */
export const powerRuns = (samples: readonly FtpSample[], rest: readonly RestWindow[]): PowerSecond[][] => {
  const runs: PowerSecond[][] = [];
  let current: PowerSecond[] = [];
  let lastT = Number.NEGATIVE_INFINITY;
  let lastPower: { t: number; power: number } | undefined;
  const close = (): void => {
    if (current.length > 0) runs.push(current);
    current = [];
  };
  for (const sample of samples) {
    if (inRest(sample.t, rest) || sample.t - lastT > MAX_GAP_SECONDS) close();
    lastT = sample.t;
    if (inRest(sample.t, rest)) continue;
    const power = powerAt(sample, lastPower);
    if (power === undefined) {
      close();
      continue;
    }
    if (sample.power !== undefined) lastPower = { t: sample.t, power: sample.power };
    current.push({ t: sample.t, power, heartRate: sample.heartRate });
  }
  close();
  return runs;
};

const powerAt = (sample: FtpSample, last: { t: number; power: number } | undefined): number | undefined => {
  if (sample.power !== undefined && Number.isFinite(sample.power)) return Math.max(0, sample.power);
  if (last !== undefined && sample.t - last.t <= MAX_POWER_HOLE_SECONDS) return last.power;
  return undefined;
};

export interface MeanPowerWindow {
  readonly watts: number;
  readonly seconds: PowerSecond[];
}

/** The strongest `windowSeconds`-long window across the runs, or undefined when none is that long. */
export const bestMeanPower = (runs: readonly PowerSecond[][], windowSeconds: number): MeanPowerWindow | undefined => {
  let best: { sum: number; run: PowerSecond[]; start: number } | undefined;
  for (const run of runs) {
    if (run.length < windowSeconds) continue;
    let sum = 0;
    for (let i = 0; i < run.length; i += 1) {
      sum += run[i]!.power;
      if (i >= windowSeconds) sum -= run[i - windowSeconds]!.power;
      if (i >= windowSeconds - 1 && (best === undefined || sum > best.sum)) {
        best = { sum, run, start: i - windowSeconds + 1 };
      }
    }
  }
  if (best === undefined) return undefined;
  return { watts: best.sum / windowSeconds, seconds: best.run.slice(best.start, best.start + windowSeconds) };
};

/**
 * Paul's Law: the power a rower who held `watts` for `seconds` could hold
 * for an hour. Solves pace_h = pace + 5·log2(D_h / d) with D_h = 3600·500 / pace_h
 * by bisection (the right-hand side falls as pace_h rises, so the root is unique).
 */
export const paulsLawHourPower = (watts: number, seconds: number): number => {
  const pace = paceFromPower(watts);
  if (pace === undefined || seconds <= 0) return 0;
  const distance = (seconds * 500) / pace;
  const gap = (hourPace: number): number =>
    hourPace - pace - PAULS_LAW_SECONDS_PER_DOUBLING * Math.log2((HOUR_SECONDS * 500) / hourPace / distance);
  let lo = pace * 0.5;
  let hi = pace * 2;
  for (let i = 0; i < 60; i += 1) {
    const mid = (lo + hi) / 2;
    if (gap(mid) > 0) hi = mid;
    else lo = mid;
  }
  return powerFromPaceExact((lo + hi) / 2);
};

/** True when the window's mean heart rate says the effort was easy. */
const looksEasy = (seconds: readonly PowerSecond[], maxHr: number | null | undefined): boolean => {
  if (maxHr === undefined || maxHr === null || maxHr <= 0) return false;
  const rates = seconds.flatMap((s) => (s.heartRate !== undefined && s.heartRate > 0 ? [s.heartRate] : []));
  if (rates.length < seconds.length / 2) return false;
  const mean = rates.reduce((a, b) => a + b, 0) / rates.length;
  return mean < EASY_EFFORT_HR_SHARE * maxHr;
};

const toEstimate = (
  ftp: number,
  method: FtpMethod,
  window: MeanPowerWindow,
  confidence: FtpConfidence,
): FtpEstimate => {
  const ftpWatts = Math.round(ftp);
  return {
    ftpWatts,
    pacePer500: paceFromPower(ftpWatts) ?? 0,
    method,
    windowSeconds: window.seconds.length,
    windowWatts: window.watts,
    confidence,
  };
};

/** #1762 — estimate FTP from a row; a reason instead when it cannot be done. */
export const estimateFtp = (input: FtpInput): FtpResult => {
  const runs = powerRuns(input.samples, input.rest ?? []);
  if (!runs.some((run) => run.some((s) => s.power > 0))) return { reason: 'no-power' };
  const best20 = bestMeanPower(runs, BEST20_SECONDS);
  if (best20 !== undefined) {
    const confidence = looksEasy(best20.seconds, input.maxHr) ? 'rough' : 'reliable';
    return toEstimate(best20.watts * BEST20_FACTOR, 'best20', best20, confidence);
  }
  const longest = Math.max(...runs.map((run) => run.length));
  if (longest < MIN_WINDOW_SECONDS) return { reason: 'too-short' };
  const window = bestMeanPower(runs, longest)!;
  if (window.watts <= 0) return { reason: 'no-power' };
  return toEstimate(paulsLawHourPower(window.watts, longest), 'paulsLaw', window, 'rough');
};

/** The rest stretches of a structured workout, from its interval boundaries. */
export const restWindowsOf = (
  boundaries: readonly { readonly time: number; readonly intensity: 'active' | 'rest' }[] | undefined,
): RestWindow[] => {
  const windows: RestWindow[] = [];
  let start = 0;
  for (const boundary of boundaries ?? []) {
    if (boundary.intensity === 'rest') windows.push({ start, end: boundary.time });
    start = boundary.time;
  }
  return windows;
};

/** #1762 D5 — the shortest row, in work metres (rest excluded), that gets an estimate. */
export const FTP_MIN_WORK_METRES = 2000;

export interface FtpSessionSlice {
  readonly distance: number;
  readonly duration: number;
  readonly samples: readonly FtpSample[];
  readonly intervalBoundaries?: readonly IntervalBoundary[] | undefined;
}

/**
 * #1762 FR1 — the row's FTP estimate, or a reason: a row under
 * {@link FTP_MIN_WORK_METRES} of work is `too-short-distance`.
 */
export const estimateSessionFtp = (session: FtpSessionSlice, maxHr?: number | null): FtpResult | FtpIneligible => {
  const boundaries = session.intervalBoundaries ?? [];
  const workMetres = boundaries.some((b) => b.intensity === 'rest')
    ? computeWorkAverages({ distance: session.distance, duration: session.duration, intervalBoundaries: boundaries }).distance
    : session.distance;
  if (!(workMetres >= FTP_MIN_WORK_METRES)) return { reason: 'too-short-distance' };
  return estimateFtp({ samples: session.samples, rest: restWindowsOf(boundaries), maxHr });
};

export type FtpIneligible = { readonly reason: 'too-short-distance' };

/** The rower's intervals.icu rowing sport settings: their id and FTP (null when unset). */
export interface RowingFtpSetting {
  readonly id: string;
  readonly ftp: number | null;
}

/**
 * #1762 FR7 — the Rowing entry of intervals.icu's sport-settings list
 * (`GET /api/v1/athlete/{id}/sport-settings`), or null when there is none.
 */
export const rowingFtpFromSportSettings = (body: unknown): RowingFtpSetting | null => {
  if (!Array.isArray(body)) return null;
  for (const entry of body) {
    if (typeof entry !== 'object' || entry === null) continue;
    const types: unknown = 'types' in entry ? entry.types : undefined;
    if (!Array.isArray(types) || !types.some((t) => typeof t === 'string' && /row/i.test(t))) continue;
    const id: unknown = 'id' in entry ? entry.id : undefined;
    const ftp: unknown = 'ftp' in entry ? entry.ftp : undefined;
    if (typeof id !== 'number' && typeof id !== 'string') return null;
    return { id: String(id), ftp: typeof ftp === 'number' && Number.isFinite(ftp) && ftp > 0 ? ftp : null };
  }
  return null;
};
