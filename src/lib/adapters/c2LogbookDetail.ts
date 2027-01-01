// #1714 FR13 (D4 decided 2026-12-30: option b) — the rest of the row for the
// Concept2 Logbook result: calories, heart rate, the intervals or splits,
// rest, and one entry per stroke.
//
// Units are the Logbook's: times in tenths of a second, pace in tenths of a
// second per 500 m, stroke distance in decimetres, everything else in whole
// metres, kcal, bpm and strokes per minute. Field names follow the Logbook
// results API (v1) as third-party clients read them back (`heart_rate`
// {average, min, max, ending}, `rest_time` tenths, `rest_distance` m,
// `workout.splits`, stroke `t`/`d`/`p`/`spm`/`hr`); the official page was out
// of this build's reach, so the push falls back to the summary-only result
// if the Logbook refuses the detail (`C2PushService`).
//
// Pure: unit-tested without a network.

import { withSessionHeartRate } from '../domain/heartRateStream';
import type { WorkoutSession } from '../types/index';
import type { DeviceSplit } from '../domain/deviceRecords';

export interface C2HeartRate {
  average?: number | undefined;
  min?: number | undefined;
  max?: number | undefined;
  ending?: number | undefined;
  recovery?: number | undefined;
  /** Intervals and splits only: heart rate at the end of the rest. */
  rest?: number | undefined;
}

/**
 * A split: the Logbook takes only these keys on one (its documentation, read
 * 2026-12-31). `type`, `rest_time` and `rest_distance` are for intervals only.
 */
export interface C2Split {
  /** Tenths of a second. */
  time: number;
  /** Metres. */
  distance: number;
  calories_total?: number | undefined;
  stroke_rate?: number | undefined;
  heart_rate?: C2HeartRate | undefined;
}

/** An interval: a split with its type and the rest after it (required, 0 for none). */
export interface C2Interval extends C2Split {
  type: 'distance' | 'time';
  /** Tenths of a second of rest after the interval. Required by the Logbook. */
  rest_time: number;
  /** Metres rowed in that rest. */
  rest_distance?: number | undefined;
}

export interface C2Stroke {
  /** Tenths of a second into the row. */
  t: number;
  /** Decimetres into the row. */
  d: number;
  /** Pace, tenths of a second per 500 m. */
  p: number;
  spm: number;
  hr?: number | undefined;
}

export interface C2Detail {
  calories_total?: number | undefined;
  stroke_rate?: number | undefined;
  heart_rate?: C2HeartRate | undefined;
  rest_time?: number | undefined;
  rest_distance?: number | undefined;
  workout?: { splits?: C2Split[]; intervals?: C2Interval[] } | undefined;
  stroke_data?: C2Stroke[] | undefined;
}

const tenths = (seconds: number): number => Math.round(seconds * 10);
const bpm = (n: number | undefined): number | undefined =>
  n !== undefined && Number.isFinite(n) && n > 0 && n < 255 ? Math.round(n) : undefined;
const positive = (n: number | undefined): number | undefined =>
  n !== undefined && Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;

/** Leave out keys whose value is undefined, so the JSON carries only what is known. */
function compact<T extends object>(value: T): T {
  for (const key of Object.keys(value)) {
    if (Reflect.get(value, key) === undefined) Reflect.deleteProperty(value, key);
  }
  return value;
}

function heartRate(hr: C2HeartRate): C2HeartRate | undefined {
  const out = compact({ ...hr });
  return Object.keys(out).length > 0 ? out : undefined;
}

const workRecords = (splits: readonly DeviceSplit[]): DeviceSplit[] => splits.filter((s) => (s.time ?? 0) > 0 && s.type !== 2);

/**
 * True when the PM5 ran an interval workout: some record has rest after it.
 * A Just Row or a split workout also sends a record per split, with no rest;
 * those are splits to the Logbook, not intervals (2026-12-31).
 */
export function isIntervalRow(splits: readonly DeviceSplit[]): boolean {
  return workRecords(splits).some((s) => (s.restTime ?? 0) > 0);
}

/** Where each interval's work sits on the row's record timeline (rest included). */
function intervalWindows(records: readonly DeviceSplit[]): Array<{ start: number; end: number; startD: number }> {
  let clock = 0;
  let along = 0;
  return records.map((s) => {
    const window = { start: clock, end: clock + (s.time ?? 0), startD: along };
    clock += (s.time ?? 0) + (s.restTime ?? 0);
    along += (s.distance ?? 0) + (s.restDistance ?? 0);
    return window;
  });
}

/** One Logbook interval per PM5 split record, its rest folded in (as the PM5 shows it). */
function intervalsFrom(splits: readonly DeviceSplit[]): C2Interval[] {
  return workRecords(splits).map((s) => compact<C2Interval>({
    type: s.type === 0 ? 'time' : 'distance',
    time: tenths(s.time ?? 0),
    distance: Math.round(s.distance ?? 0),
    calories_total: positive(s.calories),
    stroke_rate: positive(s.strokeRate),
    heart_rate: heartRate({ average: bpm(s.workHeartRate), rest: bpm(s.restHeartRate) }),
    rest_time: (s.restTime ?? 0) > 0 ? tenths(s.restTime ?? 0) : 0,
    rest_distance: (s.restDistance ?? 0) > 0 ? Math.round(s.restDistance ?? 0) : undefined,
  }));
}

/** Our 500 m splits (cumulative time and distance) as Logbook splits of their own length. */
function splitsFrom(session: Pick<WorkoutSession, 'splits' | 'distance' | 'duration'>): C2Split[] {
  let time = 0;
  let distance = 0;
  const whole = session.splits.map((s) => {
    const split = compact<C2Split>({
      time: tenths(s.time - time),
      distance: Math.round(s.distance - distance),
      heart_rate: heartRate({ average: bpm(s.heartRate) }),
    });
    time = s.time;
    distance = s.distance;
    return split;
  });
  // The Logbook checks that the splits add up to the row (2026-12-31): the
  // metres after the last whole 500 m are a last, shorter split.
  const tailMetres = Math.round(session.distance - distance);
  const tailTime = tenths(session.duration - time);
  if (whole.length > 0 && tailMetres >= 1 && tailTime > 0) {
    whole.push({ time: tailTime, distance: tailMetres });
  } else if (whole.length > 0 && (tailTime > 0 || tailMetres !== 0)) {
    // A pause after the last split covers no metres: its time still belongs
    // to the row, so it goes on the last split (12-31, a row ending paused).
    // Likewise metres that landed in under a tenth of a second (01-01,
    // fast-check seed 1414464771: 502 m sent as 500).
    const last = whole[whole.length - 1]!;
    whole[whole.length - 1] = { ...last, time: last.time + Math.max(0, tailTime), distance: last.distance + tailMetres };
  }
  return whole;
}

/** The Logbook detail for a row. Absent parts are left out, never sent as zero. */
export function buildC2Detail(recorded: WorkoutSession): C2Detail {
  const session = withSessionHeartRate(recorded);
  const summary = session.deviceSummary;
  const heartRates = session.samples.map((s) => bpm(s.heartRate)).filter((n): n is number => n !== undefined);
  const lastHr = heartRates[heartRates.length - 1];
  const records = session.deviceSplits ?? [];
  const intervals = isIntervalRow(records) ? intervalsFrom(records) : [];
  const splits = intervals.length > 0 ? [] : splitsFrom(session);
  // "For interval workouts, time and distance start again at 0 for each
  // interval" (Logbook documentation). Strokes in a rest are not sent.
  const windows = intervals.length > 0 ? intervalWindows(workRecords(records)) : [{ start: 0, end: Infinity, startD: 0 }];
  const strokes: C2Stroke[] = (session.strokes ?? [])
    .filter((s) => s.pace !== undefined && s.spm !== undefined)
    .flatMap((s) => {
      const w = windows.find((x) => s.t >= x.start && s.t <= x.end);
      if (!w) return [];
      return [compact<C2Stroke>({
        t: tenths(s.t - w.start),
        d: Math.max(0, Math.round((s.d - w.startD) * 10)),
        p: tenths(s.pace ?? 0),
        spm: Math.round(s.spm ?? 0),
        hr: bpm(s.heartRate),
      })];
    });
  // `intervalRestTime` (0x003A) is the rest programmed per interval, not the
  // total, so the total comes from the split records.
  const restTime = intervals.reduce((sum, i) => sum + (i.rest_time ?? 0) / 10, 0);
  const restDistance = summary?.totalRestDistance
    ?? intervals.reduce((sum, i) => sum + (i.rest_distance ?? 0), 0);
  const spms = session.samples.map((s) => s.cadence).filter((n): n is number => n !== undefined && n > 0);
  return compact<C2Detail>({
    calories_total: positive(session.calories) ?? positive(summary?.totalCalories),
    stroke_rate: positive(summary?.averageStrokeRate)
      ?? (spms.length > 0 ? positive(spms.reduce((a, b) => a + b, 0) / spms.length) : undefined),
    heart_rate: heartRate({
      average: bpm(session.heartRateAvg) ?? bpm(summary?.averageHeartRate),
      min: heartRates.length > 0 ? Math.min(...heartRates) : bpm(summary?.minHeartRate),
      max: bpm(session.heartRateMax) ?? bpm(summary?.maxHeartRate),
      ending: bpm(summary?.endingHeartRate) ?? lastHr,
      recovery: bpm(summary?.recoveryHeartRate),
    }),
    rest_time: restTime > 0 ? tenths(restTime) : undefined,
    rest_distance: restDistance > 0 ? Math.round(restDistance) : undefined,
    workout: intervals.length > 0 ? { intervals } : splits.length > 0 ? { splits } : undefined,
    stroke_data: strokes.length > 0 ? strokes : undefined,
  });
}
