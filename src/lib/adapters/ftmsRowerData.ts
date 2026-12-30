import type { PM5Data } from '../types';

/**
 * The readings one FTMS Rower Data notification (characteristic 0x2AD1)
 * carries. A field the frame's flags leave out is absent, so the caller
 * keeps its last value; a field present on the wire is always a number.
 */
export interface RowerDataFrame {
  cadence?: number;
  strokeCount?: number;
  distance?: number;
  pace?: number;
  averagePace?: number;
  power?: number;
  calories?: number;
  heartRate?: number;
  elapsedTime?: number;
  // #1714 FR2 — the rest of the frame.
  averageStrokeRate?: number;
  averagePower?: number;
  resistanceLevel?: number;
  energyPerHour?: number;
  energyPerMinute?: number;
  metabolicEquivalent?: number;
  remainingTime?: number;
}

/** One optional field of the frame, in wire order. */
interface RowerDataField {
  /** Whether the frame's flags say this field is present. */
  present: (flags: number) => boolean;
  /** Its size on the wire. */
  bytes: number;
  /** The readings it carries; absent for a field we skip over. */
  read?: (view: DataView, offset: number) => RowerDataFrame;
}

const flagSet = (bit: number) => (flags: number) => (flags & bit) !== 0;

/** `{ [key]: value }` unless the value is the field's "not available" sentinel. */
function available<K extends keyof RowerDataFrame>(key: K, value: number, sentinel: number): Partial<RowerDataFrame> {
  return value === sentinel ? {} : { [key]: value };
}

const readUint24 = (view: DataView, offset: number): number =>
  view.getUint8(offset) | (view.getUint8(offset + 1) << 8) | (view.getUint8(offset + 2) << 16);

/**
 * Bluetooth SIG FTMS 1.0.1 §4.9.1, field by field in the order they follow
 * the 16-bit flags. All multi-byte fields are little-endian.
 */
const ROWER_DATA_FIELDS: readonly RowerDataField[] = [
  // Bit 0 is inverted ("More Data"): 0 means the basic data IS present.
  // §4.9.1.1 Stroke Rate is uint8 at 0.5 spm; the half is kept, rounding is
  // a display choice (#1123 FR4). #1179 FR1 — the stroke count feeds the
  // 4-stroke compliance window.
  {
    present: (flags) => (flags & 0x0001) === 0,
    bytes: 3,
    read: (view, offset) => ({ cadence: view.getUint8(offset) / 2, strokeCount: view.getUint16(offset + 1, true) }),
  },
  // §4.9.1.3 Average Stroke Rate, uint8 at 0.5 spm (#1714 FR2).
  { present: flagSet(0x0002), bytes: 1, read: (view, offset) => ({ averageStrokeRate: view.getUint8(offset) / 2 }) },
  // Total Distance, uint24 metres.
  { present: flagSet(0x0004), bytes: 3, read: (view, offset) => ({ distance: readUint24(view, offset) }) },
  // §4.9.1.5 Instantaneous Pace: Unit = second, Resolution = 1, so the raw
  // uint16 is already seconds per 500 m, which is what PM5Data.pace means.
  // An earlier `/ 100` assumed centiseconds and made every compliant FTMS
  // rower's live pace read 100× too fast (2:00 shown as 0:01) — #1123.
  { present: flagSet(0x0008), bytes: 2, read: (view, offset) => ({ pace: view.getUint16(offset, true) }) },
  // §4.9.1.6 Average Pace: same unit and resolution as Instantaneous Pace.
  { present: flagSet(0x0010), bytes: 2, read: (view, offset) => ({ averagePace: view.getUint16(offset, true) }) },
  // Instantaneous Power, sint16 watts.
  { present: flagSet(0x0020), bytes: 2, read: (view, offset) => ({ power: view.getInt16(offset, true) }) },
  // §4.9.1.8 Average Power, sint16 watts (#1714 FR2).
  { present: flagSet(0x0040), bytes: 2, read: (view, offset) => ({ averagePower: view.getInt16(offset, true) }) },
  // §4.9.1.9 Resistance Level, sint16, unitless at resolution 1 (FTMS
  // 1.0.1; 0.1 in the later Resistance Level Range) — kept as sent (#1714 FR2).
  { present: flagSet(0x0080), bytes: 2, read: (view, offset) => ({ resistanceLevel: view.getInt16(offset, true) }) },
  // Total Energy (uint16 kcal) + Energy Per Hour (uint16 kcal) + Energy Per
  // Minute (uint8 kcal). 0xFFFF / 0xFF mean "not available" (#1714 FR2).
  {
    present: flagSet(0x0100),
    bytes: 5,
    read: (view, offset) => ({
      calories: view.getUint16(offset, true),
      ...available('energyPerHour', view.getUint16(offset + 2, true), 0xffff),
      ...available('energyPerMinute', view.getUint8(offset + 4), 0xff),
    }),
  },
  // Heart Rate, uint8 bpm.
  { present: flagSet(0x0200), bytes: 1, read: (view, offset) => ({ heartRate: view.getUint8(offset) }) },
  // §4.9.1.13 Metabolic Equivalent, uint8 at 0.1 (#1714 FR2).
  { present: flagSet(0x0400), bytes: 1, read: (view, offset) => ({ metabolicEquivalent: view.getUint8(offset) / 10 }) },
  // Elapsed Time, uint16 seconds.
  { present: flagSet(0x0800), bytes: 2, read: (view, offset) => ({ elapsedTime: view.getUint16(offset, true) }) },
  // §4.9.1.15 Remaining Time, uint16 seconds (#1714 FR2).
  { present: flagSet(0x1000), bytes: 2, read: (view, offset) => ({ remainingTime: view.getUint16(offset, true) }) },
];

/**
 * Reads a Rower Data notification into the readings it carries, or null
 * when the frame is cut short before a field its flags promise.
 */
export function parseRowerDataFrame(view: DataView): RowerDataFrame | null {
  const flags = view.getUint16(0, true);
  let offset = 2;
  let frame: RowerDataFrame = {};
  for (const field of ROWER_DATA_FIELDS) {
    if (!field.present(flags)) continue;
    if (offset + field.bytes > view.byteLength) return null;
    if (field.read) frame = { ...frame, ...field.read(view, offset) };
    offset += field.bytes;
  }
  return frame;
}

/**
 * The reading after `frame`: each field the frame carries replaces the last
 * value (explicit zeroes included), every other field keeps it.
 */
export function mergeRowerDataFrame(previous: PM5Data, frame: RowerDataFrame): PM5Data {
  return {
    pace: frame.pace ?? previous.pace,
    averagePace: frame.averagePace ?? previous.averagePace,
    distance: frame.distance ?? previous.distance,
    elapsedTime: frame.elapsedTime ?? previous.elapsedTime,
    power: frame.power ?? previous.power,
    cadence: frame.cadence ?? previous.cadence,
    strokeCount: frame.strokeCount ?? previous.strokeCount,
    heartRate: frame.heartRate ?? previous.heartRate,
    calories: frame.calories ?? previous.calories,
    ...optional({
      averageStrokeRate: frame.averageStrokeRate ?? previous.averageStrokeRate,
      averagePower: frame.averagePower ?? previous.averagePower,
      resistanceLevel: frame.resistanceLevel ?? previous.resistanceLevel,
      energyPerHour: frame.energyPerHour ?? previous.energyPerHour,
      energyPerMinute: frame.energyPerMinute ?? previous.energyPerMinute,
      metabolicEquivalent: frame.metabolicEquivalent ?? previous.metabolicEquivalent,
      remainingTime: frame.remainingTime ?? previous.remainingTime,
    }),
  };
}

/** The entries that have a value: a field neither frame carried stays absent. */
function optional(values: Record<string, number | undefined>): Partial<PM5Data> {
  return Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined));
}
