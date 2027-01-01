// #1714 FR6–FR10 — the pure parts of writing the whole row to FIT: the
// record timeline (1 Hz records and one record per stroke, in time order),
// the per-window totals laps and the session carry, the laps the PM5's own
// split records give, the device_info rows and the hrv chunks.
//
// Only `fitEncoderService` imports this, so it rides in the encoder's lazy
// chunk. No bytes are written here: the encoder owns the wire format.

import type { ActivitySample, WorkoutSession } from '../types/index';
import { deviceLaps, type ConnectedDevice } from '../domain/deviceRecords';
import type { StrokeRecord } from '../domain/strokeStream';

/** One record on the file's timeline. */
export type TimelineEntry =
  | { readonly kind: 'sample'; readonly t: number; readonly sample: ActivitySample }
  | { readonly kind: 'stroke'; readonly t: number; readonly stroke: StrokeRecord };

/**
 * The 1 Hz samples and the strokes, merged in time order (#1714 FR8, D1
 * decided 2026-12-30: option a). A sample and a stroke in the same second
 * keep their own times: the sample is stamped on the whole second and the
 * stroke a fraction after it, so the sample goes first.
 */
export function recordTimeline(
  samples: readonly ActivitySample[],
  strokes: readonly StrokeRecord[] = [],
): TimelineEntry[] {
  const out: TimelineEntry[] = [];
  let i = 0;
  let j = 0;
  while (i < samples.length || j < strokes.length) {
    const sample = samples[i];
    const stroke = strokes[j];
    if (sample && (!stroke || sample.t <= stroke.t)) {
      out.push({ kind: 'sample', t: sample.t, sample });
      i++;
    } else if (stroke) {
      out.push({ kind: 'stroke', t: stroke.t, stroke });
      j++;
    }
  }
  return out;
}

/** Whole seconds and the RITA `TimestampMs` remainder (truncated, never rounded up). */
export function splitSeconds(t: number): { whole: number; ms: number } {
  const whole = Math.floor(t);
  return { whole, ms: Math.min(999, Math.floor((t - whole) * 1000 + 1e-6)) };
}

/** What a lap or the session adds up to over [from, to] on the record timeline. */
export interface WindowTotals {
  readonly calories?: number | undefined;
  readonly maxHeartRate?: number | undefined;
  readonly minHeartRate?: number | undefined;
  readonly averageCadence?: number | undefined;
  readonly maxCadence?: number | undefined;
  readonly maxPower?: number | undefined;
  readonly totalWork?: number | undefined;
  readonly strokes?: number | undefined;
  readonly averageStrokeDistance?: number | undefined;
}

const finitePositive = (n: number | undefined): n is number => n !== undefined && Number.isFinite(n) && n > 0;

function extreme(values: readonly number[], pick: 'max' | 'min'): number | undefined {
  if (values.length === 0) return undefined;
  return pick === 'max' ? Math.max(...values) : Math.min(...values);
}

/**
 * Totals over (from, to]: maxima and minima from the 1 Hz samples, work and
 * stroke count from the strokes, calories from the cumulative calorie count.
 * `distance` is the window's metres, for the average metres per stroke.
 */
export function windowTotals(
  session: Pick<WorkoutSession, 'samples' | 'strokes'>,
  from: number,
  to: number,
  distance: number,
): WindowTotals {
  const samples = session.samples.filter((s) => s.t > from && s.t <= to);
  const heartRates = samples.map((s) => s.heartRate).filter(finitePositive);
  const cadences = samples.map((s) => s.cadence).filter(finitePositive);
  const powers = samples.map((s) => s.power).filter(finitePositive);
  const strokes = (session.strokes ?? []).filter((s) => s.t > from && s.t <= to);
  const works = strokes.map((s) => s.work).filter(finitePositive);
  const calories = caloriesBetween(session.samples, from, to);
  return {
    calories,
    maxHeartRate: extreme(heartRates, 'max'),
    minHeartRate: extreme(heartRates, 'min'),
    averageCadence: cadences.length > 0 ? cadences.reduce((a, b) => a + b, 0) / cadences.length : undefined,
    maxCadence: extreme(cadences, 'max'),
    maxPower: extreme(powers, 'max'),
    totalWork: works.length > 0 ? works.reduce((a, b) => a + b, 0) : undefined,
    strokes: strokes.length > 0 ? strokes.length : undefined,
    averageStrokeDistance: strokes.length > 0 && distance > 0 ? distance / strokes.length : undefined,
  };
}

/** Calories burned in (from, to], from the samples' cumulative count. */
function caloriesBetween(samples: readonly ActivitySample[], from: number, to: number): number | undefined {
  let before: number | undefined;
  let last: number | undefined;
  for (const s of samples) {
    if (s.calories === undefined || !Number.isFinite(s.calories)) continue;
    if (s.t <= from) before = s.calories;
    else if (s.t <= to) last = s.calories;
  }
  if (last === undefined) return undefined;
  const burned = last - (before ?? 0);
  return burned > 0 ? Math.round(burned) : undefined;
}

/** A lap as the encoder writes it, from whichever source the row has. */
export interface FitLap {
  readonly start: number;
  readonly end: number;
  readonly distance: number;
  readonly intensity: 'active' | 'rest';
  readonly pace?: number | undefined;
  readonly power?: number | undefined;
  readonly heartRate?: number | undefined;
  readonly cadence?: number | undefined;
  readonly calories?: number | undefined;
}

/**
 * Laps from the PM5's split records (#1714 FR9, D2 decided 2026-12-30:
 * option a), or none when the row has no complete split record.
 */
export function pm5Laps(session: Pick<WorkoutSession, 'deviceSplits'>): FitLap[] {
  return deviceLaps(session.deviceSplits ?? []).map((lap) => ({
    start: lap.start,
    end: lap.start + lap.seconds,
    distance: lap.distance,
    intensity: lap.intensity,
    pace: lap.pace ?? (lap.distance > 0 ? (lap.seconds * 500) / lap.distance : undefined),
    power: lap.power,
    heartRate: lap.heartRate,
    cadence: lap.strokeRate,
    calories: lap.calories,
  }));
}

/** FIT `manufacturer` values the file uses. */
export const MANUFACTURER = { concept2: 40, development: 255 } as const;

/** FIT `source_type`: how a device_info's device was reached. */
export const SOURCE_TYPE = { bluetoothLowEnergy: 3, local: 5 } as const;

/** FIT `ble_device_type` for a strap. */
export const BLE_DEVICE_TYPE_HEART_RATE = 1;

export interface DeviceInfoRow {
  readonly deviceIndex: number;
  readonly deviceType?: number | undefined;
  readonly manufacturer: number;
  readonly serialNumber?: number | undefined;
  readonly product?: number | undefined;
  readonly sourceType: number;
  readonly productName: string;
  /** Firmware and hardware revisions as the device gave them. */
  readonly descriptor?: string | undefined;
}

/**
 * One device_info per device (#1714 FR10): the app first, as the file's
 * creator (device index 0), then each device rowed on. A serial number is
 * written only when it is a plain number that fits FIT's uint32z.
 */
export function deviceInfoRows(devices: readonly ConnectedDevice[] = []): DeviceInfoRow[] {
  const rows: DeviceInfoRow[] = [
    {
      deviceIndex: 0,
      manufacturer: MANUFACTURER.development,
      product: 1,
      sourceType: SOURCE_TYPE.local,
      productName: 'VirtualRow',
    },
  ];
  devices.forEach((device, i) => {
    const serial = device.serialNumber !== undefined && /^\d{1,10}$/.test(device.serialNumber)
      ? Number(device.serialNumber)
      : undefined;
    const revisions = [
      device.firmwareRevision ? `fw ${device.firmwareRevision}` : undefined,
      device.hardwareRevision ? `hw ${device.hardwareRevision}` : undefined,
    ].filter((s): s is string => s !== undefined);
    rows.push({
      deviceIndex: i + 1,
      deviceType: device.role === 'heart-rate' ? BLE_DEVICE_TYPE_HEART_RATE : undefined,
      manufacturer: /concept2/i.test(device.manufacturer ?? '') || device.kind === 'pm5'
        ? MANUFACTURER.concept2
        : MANUFACTURER.development,
      serialNumber: serial !== undefined && serial > 0 && serial < 2 ** 32 - 1 ? serial : undefined,
      sourceType: SOURCE_TYPE.bluetoothLowEnergy,
      productName: device.model ?? device.name ?? (device.role === 'heart-rate' ? 'Heart rate strap' : 'Rower'),
      descriptor: revisions.length > 0 ? revisions.join(' ') : undefined,
    });
  });
  return rows;
}

/** RR intervals per hrv message: the FIT profile's `time` array holds five. */
export const HRV_PER_MESSAGE = 5;

/** The strap's RR intervals in seconds, five to a message, the last padded with none. */
export function hrvChunks(rrIntervals: WorkoutSession['rrIntervals'] = []): Array<Array<number | undefined>> {
  const chunks: Array<Array<number | undefined>> = [];
  for (let i = 0; i < rrIntervals.length; i += HRV_PER_MESSAGE) {
    const chunk: Array<number | undefined> = rrIntervals
      .slice(i, i + HRV_PER_MESSAGE)
      // uint16 at scale 1000: up to 65.534 s, far beyond any heartbeat.
      .map((rr) => (rr.ms > 0 && rr.ms < 65_535 ? rr.ms / 1000 : undefined));
    while (chunk.length < HRV_PER_MESSAGE) chunk.push(undefined);
    chunks.push(chunk);
  }
  return chunks;
}
