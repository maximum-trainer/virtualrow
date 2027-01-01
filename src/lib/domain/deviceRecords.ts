// #1714 FR4 — what a rowing machine says about itself and about the row,
// beyond the live readings: the PM5's own split/interval records
// (0x0037 + 0x0038), its end-of-workout summary (0x0039 + 0x003A + 0x003C),
// the devices connected for the row, and a strap's RR intervals.
//
// Pure and framework-free. The adapters fill these; the FIT encoder and the
// Concept2 Logbook payload read them.

/** One half of a PM5 split record, as one notification carries it. */
export interface DeviceSplitPart {
  /** The PM5's split/interval number, counted from 1. Both halves carry it. */
  readonly number: number;
  /** 0x0037: split/interval time, seconds (0.1 s on the wire). */
  readonly time?: number | undefined;
  /** 0x0037: split/interval distance, metres. */
  readonly distance?: number | undefined;
  /** 0x0037: rest after this interval, seconds. 0 on a plain split. */
  readonly restTime?: number | undefined;
  /** 0x0037: metres the flywheel ran on during that rest. */
  readonly restDistance?: number | undefined;
  /** 0x0037: OBJ_INTERVALTYPE_T (0 time, 1 distance, 2 rest, …). */
  readonly type?: number | undefined;
  /** 0x0038: average stroke rate, spm. */
  readonly strokeRate?: number | undefined;
  /** 0x0038: average heart rate while working, bpm (0 = no strap). */
  readonly workHeartRate?: number | undefined;
  /** 0x0038: heart rate at the end of the rest, bpm (0 = none). */
  readonly restHeartRate?: number | undefined;
  /** 0x0038: average pace, seconds per 500 m. */
  readonly pace?: number | undefined;
  /** 0x0038: calories, kcal. */
  readonly calories?: number | undefined;
  /** 0x0038: average calorie rate, kcal per hour. */
  readonly caloriesPerHour?: number | undefined;
  /** 0x0038: average speed, m/s. */
  readonly speed?: number | undefined;
  /** 0x0038: average power, W. */
  readonly power?: number | undefined;
  /** 0x0038: average drag factor (255 = none). */
  readonly dragFactor?: number | undefined;
}

/** A whole PM5 split record: both halves merged by split number. */
export type DeviceSplit = DeviceSplitPart;

/** The PM5's end-of-workout summary, merged from 0x0039, 0x003A and 0x003C. */
export interface DeviceSummary {
  /** Work time, seconds (rest excluded). */
  readonly workTime?: number | undefined;
  /** Work distance, metres. */
  readonly workDistance?: number | undefined;
  readonly averageStrokeRate?: number | undefined;
  readonly endingHeartRate?: number | undefined;
  readonly averageHeartRate?: number | undefined;
  readonly minHeartRate?: number | undefined;
  readonly maxHeartRate?: number | undefined;
  /** Heart rate a minute after the row; sent in a second 0x0039. */
  readonly recoveryHeartRate?: number | undefined;
  readonly dragFactor?: number | undefined;
  /** OBJ_WORKOUTTYPE_T. */
  readonly workoutType?: number | undefined;
  /** Seconds per 500 m. */
  readonly averagePace?: number | undefined;
  readonly splitType?: number | undefined;
  /** Metres or seconds per split/interval. */
  readonly splitSize?: number | undefined;
  readonly splitCount?: number | undefined;
  readonly totalCalories?: number | undefined;
  /** Workout average power, W. */
  readonly averagePower?: number | undefined;
  readonly totalRestDistance?: number | undefined;
  /** Rest per interval, seconds. */
  readonly intervalRestTime?: number | undefined;
  readonly averageCaloriesPerHour?: number | undefined;
  /** 0 RowErg (static D), 1 static C, 2 static A, … 64 BikeErg, 128 SkiErg… */
  readonly ergMachineType?: number | undefined;
  /** PM5 log entry date and time, as the monitor encodes them. */
  readonly logEntryDate?: number | undefined;
  readonly logEntryTime?: number | undefined;
}

/** A device connected for the row (#1714 FR10 → FIT `device_info`). */
export interface ConnectedDevice {
  readonly role: 'rower' | 'heart-rate';
  /** `pm5`, `ftms` or `smartrow` for a rower. */
  readonly kind?: string | undefined;
  readonly name?: string | undefined;
  readonly manufacturer?: string | undefined;
  readonly model?: string | undefined;
  readonly serialNumber?: string | undefined;
  readonly hardwareRevision?: string | undefined;
  readonly firmwareRevision?: string | undefined;
}

/** One RR interval from a strap (#1714 FR3 → FIT `hrv`). */
export interface RrInterval {
  /** Seconds into the row when the strap reported it. */
  readonly t: number;
  /** Beat-to-beat interval, milliseconds. */
  readonly ms: number;
}

/** Strips undefined so `{...a, ...b}` never overwrites a value with nothing. */
function defined<T extends object>(value: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [key, v] of Object.entries(value)) {
    if (v !== undefined) Reflect.set(out, key, v);
  }
  return out;
}

/**
 * Merge one split half into the list, by split number. A half for a number
 * already in the list fills that record; a new number starts a record at the
 * end. A number lower than the last record's starts a new record too: the
 * PM5 restarts split numbers in a new workout on the same session.
 */
export function mergeDeviceSplit(splits: readonly DeviceSplit[], part: DeviceSplitPart): DeviceSplit[] {
  const last = splits[splits.length - 1];
  if (last && last.number === part.number) {
    return [...splits.slice(0, -1), { ...last, ...defined(part) }];
  }
  return [...splits, { ...defined(part), number: part.number }];
}

/** Merge a summary frame's fields into what the session already has. */
export function mergeDeviceSummary(summary: DeviceSummary | undefined, part: DeviceSummary): DeviceSummary {
  return { ...(summary ?? {}), ...defined(part) };
}

/** A FIT lap built from the PM5's own records (#1714 FR9, D2). */
export interface DeviceLap {
  readonly intensity: 'active' | 'rest';
  /** Seconds from the row's start (on the record timeline, rest included). */
  readonly start: number;
  readonly seconds: number;
  readonly distance: number;
  readonly strokeRate?: number | undefined;
  readonly heartRate?: number | undefined;
  readonly power?: number | undefined;
  readonly calories?: number | undefined;
  readonly pace?: number | undefined;
}

/** The PM5's "no value" byte for drag factor and heart rate. */
const NONE = 255;
const real = (n: number | undefined): number | undefined =>
  n !== undefined && Number.isFinite(n) && n > 0 && n !== NONE ? n : undefined;

/**
 * Laps from the PM5's split records (#1714 FR9, D2 decided 2026-12-30:
 * option a). Each record becomes an active lap of the PM5's split time and
 * distance; a record with rest after it adds a rest lap of the rest time and
 * the metres rowed in it. Laps run back to back from the row's start, so
 * their times sum to the PM5's work plus rest time.
 *
 * A record without a time or distance is skipped: it is half a record whose
 * other half never arrived, and a lap of nothing would mislead.
 */
export function deviceLaps(splits: readonly DeviceSplit[]): DeviceLap[] {
  const laps: DeviceLap[] = [];
  let clock = 0;
  for (const split of splits) {
    const seconds = split.time ?? 0;
    const distance = split.distance ?? 0;
    if (!(seconds > 0) || !(distance >= 0)) continue;
    laps.push({
      intensity: split.type === 2 ? 'rest' : 'active',
      start: clock,
      seconds,
      distance,
      strokeRate: real(split.strokeRate),
      heartRate: real(split.workHeartRate),
      power: real(split.power),
      calories: real(split.calories),
      pace: real(split.pace),
    });
    clock += seconds;
    const rest = split.restTime ?? 0;
    if (rest > 0) {
      laps.push({
        intensity: 'rest',
        start: clock,
        seconds: rest,
        distance: Math.max(0, split.restDistance ?? 0),
        heartRate: real(split.restHeartRate),
      });
      clock += rest;
    }
  }
  return laps;
}

/** A `device-info` payload is a {@link ConnectedDevice} (it crosses an untyped event bus). */
export function isConnectedDevice(value: unknown): value is ConnectedDevice {
  if (typeof value !== 'object' || value === null) return false;
  const role: unknown = Reflect.get(value, 'role');
  return role === 'rower' || role === 'heart-rate';
}
