/**
 * A binary FIT Activity encoder (issue #221, R2).
 *
 * Hand-written rather than taken from `@garmin/fitsdk`, whose licence is
 * Garmin's own rather than an OSI one (P2.1). The SDK is a devDependency and
 * only its `Decoder` is used, by the round-trip test that gates this file — so
 * the encoder is checked against an independent reader without any non-OSI
 * code entering the bundle.
 *
 * Reached through a dynamic `import()` (P2.2), so none of this is in the main
 * chunk.
 *
 * Message order is the one intervals.icu expects of an activity file:
 *   fileId → device_info… → event(timer start) → developer declarations →
 *   record… → hrv… → event(timer stop) → lap… → session → activity
 *
 * #1714: records are the 1 Hz samples and one record per stroke, in time
 * order; laps come from the PM5's own split records when it sent them.
 *
 * The `route` the acceptance criteria name is not a parameter: R1 already
 * projects each sample onto the route polyline, so a sample carries its own
 * position and the encoder needs nothing beyond the session.
 */
import type { ActivitySample, Split, WorkoutSession } from '../types/index';
import { sessionIdToSerialNumber } from '../utils/exporters';
import { withSessionHeartRate } from '../domain/heartRateStream';
import {
  CURVE_SCALE,
  RITA_APPLICATION_ID,
  RITA_FIELD,
  RITA_PROTOCOL_VERSION,
  placeForceCurves,
  storedCurveValue,
  type RecordCurve,
} from './fitForceCurves';
import {
  HRV_PER_MESSAGE,
  deviceInfoRows,
  hrvChunks,
  pm5Laps,
  recordTimeline,
  splitSeconds,
  windowTotals,
  type DeviceInfoRow,
  type WindowTotals,
} from './fitRowingData';

/** Seconds between the Unix epoch and the FIT epoch, 1989-12-31T00:00:00Z. */
export const FIT_EPOCH_OFFSET_SECONDS = 631065600;

const SEMICIRCLES_PER_DEGREE = 2 ** 31 / 180;

/** Global message numbers, from the FIT profile. */
const MESG = {
  fileId: 0,
  deviceInfo: 23,
  hrv: 78,
  session: 18,
  lap: 19,
  record: 20,
  event: 21,
  activity: 34,
  fieldDescription: 206,
  developerDataId: 207,
} as const;

/** Enumerated field values used below, from the FIT profile's type tables. */
const FILE_TYPE_ACTIVITY = 4;
const MANUFACTURER_DEVELOPMENT = 255;
const SPORT_ROWING = 15;
const SUB_SPORT_INDOOR_ROWING = 14;
const EVENT_TIMER = 0;
const EVENT_LAP = 9;
const EVENT_SESSION = 8;
const EVENT_ACTIVITY = 26;
const EVENT_TYPE_START = 0;
const EVENT_TYPE_STOP = 1;
const ACTIVITY_TYPE_MANUAL = 0;

/**
 * FIT base types: the wire encoding of a field, and the sentinel a reader
 * treats as "this field was not recorded".
 */
const BASE = {
  enum: { id: 0x00, size: 1, invalid: 0xff },
  uint8: { id: 0x02, size: 1, invalid: 0xff },
  uint16: { id: 0x84, size: 2, invalid: 0xffff },
  sint32: { id: 0x85, size: 4, invalid: 0x7fffffff },
  uint32: { id: 0x86, size: 4, invalid: 0xffffffff },
  uint32z: { id: 0x8c, size: 4, invalid: 0 },
} as const;

type BaseType = (typeof BASE)[keyof typeof BASE];

/** One field of a message: its profile number, wire type, and scale. */
interface FieldSpec {
  num: number;
  type: BaseType;
  /** Stored value is `value * scale`, per the FIT profile. */
  scale?: number;
}

/** A developer-defined field, keyed to a field_description message. */
interface DevFieldSpec {
  /** Developer field number on the data message (0-based, our own namespace). */
  num: number;
  /** Developer data index that ties this field to its developer_data_id. */
  devDataIndex: number;
  type: BaseType;
  /** Stored value is `value * scale`, per the field_description. */
  scale?: number;
  /** Array length, for an array field (the RITA force curve). Absent means one value. */
  count?: number;
}

/** A row of values, positionally matching a field list. */
type Row = Array<number | undefined>;

/** A row of developer-field values; an array field takes an array. */
type DevRow = Array<number | readonly number[] | undefined>;

/** Bytes one developer field takes on the wire. */
function devFieldSize(dev: DevFieldSpec): number {
  return dev.type.size * (dev.count ?? 1);
}

/** A message ready to write: its definition and one row of values per record. */
interface MessageSet {
  globalNum: number;
  fields: FieldSpec[];
  rows: Row[];
  /**
   * Developer-defined fields on this message, if any. One value per
   * `devFields[i]` appears after the normal row values, in order.
   * See issue #999 FR3 — intervals.icu reads these for the drive-mechanics
   * fields the PM5 broadcasts but FIT has no native slot for.
   */
  devFields?: DevFieldSpec[] | undefined;
}

// ── Byte assembly ───────────────────────────────────────────────────────────

/** A growable little-endian byte sink. */
class ByteWriter {
  private bytes: number[] = [];

  push(...values: number[]): void {
    this.bytes.push(...values);
  }

  /**
   * Append a whole byte array. Not `push(...bytes)`: spreading a long row's
   * body (100 kB and more once force curves ride along) into one call
   * overflows the call stack.
   */
  append(bytes: Uint8Array): void {
    for (const byte of bytes) this.bytes.push(byte);
  }

  /** Write `value` as `size` little-endian bytes. */
  pushInt(value: number, size: number): void {
    // Wrap into the unsigned range first, so sint32 two's-complement falls out.
    let remaining = value < 0 ? value + 2 ** (size * 8) : value;
    for (let i = 0; i < size; i++) {
      this.bytes.push(remaining & 0xff);
      remaining = Math.floor(remaining / 256);
    }
  }

  toUint8Array(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

/** Nibble table for the FIT CRC-16, as specified in the FIT protocol document. */
const CRC_TABLE = [
  0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401,
  0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400,
];

function fitCrc(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) {
    for (const nibble of [byte & 0x0f, (byte >> 4) & 0x0f]) {
      const carry = CRC_TABLE[crc & 0x0f];
      crc = ((crc >> 4) & 0x0fff) ^ carry! ^ CRC_TABLE[nibble]!;
    }
  }
  return crc;
}

// ── Value conversion ────────────────────────────────────────────────────────

function toFitTimestamp(date: Date): number {
  return Math.round(date.getTime() / 1000) - FIT_EPOCH_OFFSET_SECONDS;
}

function toSemicircles(degrees: number | undefined): number | undefined {
  return degrees === undefined ? undefined : Math.round(degrees * SEMICIRCLES_PER_DEGREE);
}

/** Boat speed in m/s from a 500 m split pace. A zero or missing pace is no speed. */
function speedFromPace(paceSecondsPer500m: number | undefined): number | undefined {
  if (!paceSecondsPer500m || paceSecondsPer500m <= 0) return undefined;
  return 500 / paceSecondsPer500m;
}

function averageOf(
  samples: ActivitySample[],
  pick: (sample: ActivitySample) => number | undefined,
): number | undefined {
  const values = samples.map(pick).filter((value): value is number => value !== undefined);
  if (values.length === 0) return undefined;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

// ── Message writing ─────────────────────────────────────────────────────────

/**
 * Write one message set: a definition message, then its data messages.
 *
 * Every set gets local message type 0, re-defined each time. A FIT file may
 * interleave up to 16 local types, but this encoder writes each kind of
 * message in one contiguous run, so one slot is all it needs.
 *
 * When `set.devFields` is present, the definition sets the developer-fields
 * flag (0x20 in the record header) and appends the developer-field count +
 * one triple per developer field (field_number, size, developer_data_index).
 * Each row's `devValues` are written after its normal values in that order.
 */
function writeMessageSet(writer: ByteWriter, set: MessageSet, devRows: DevRow[] = []): void {
  writeDefinition(writer, 0, set);
  for (let i = 0; i < set.rows.length; i++) {
    writeData(writer, 0, set, set.rows[i]!, devRows[i]);
  }
}

/** A definition message for `set` on local message type `local`. */
function writeDefinition(writer: ByteWriter, local: number, set: Pick<MessageSet, 'globalNum' | 'fields' | 'devFields'>): void {
  const hasDev = (set.devFields?.length ?? 0) > 0;
  writer.push((hasDev ? 0x60 : 0x40) | local); // definition message (+ dev fields flag)
  writer.push(0x00); // reserved
  writer.push(0x00); // little-endian architecture
  writer.pushInt(set.globalNum, 2);
  writer.push(set.fields.length);
  for (const field of set.fields) {
    writer.push(field.num, field.type.size, field.type.id);
  }
  if (hasDev) {
    writer.push(set.devFields!.length);
    for (const dev of set.devFields!) {
      writer.push(dev.num, devFieldSize(dev), dev.devDataIndex);
    }
  }
}

/** One data message on local type `local`, laid out per `set`'s definition. */
function writeData(
  writer: ByteWriter,
  local: number,
  set: Pick<MessageSet, 'fields' | 'devFields'>,
  row: Row,
  devRow: DevRow = [],
): void {
  writer.push(local); // data message header
  row.forEach((value, j) => {
    const { type, scale } = set.fields[j]!;
    const stored = value === undefined ? type.invalid : Math.round(value * (scale ?? 1));
    writer.pushInt(stored, type.size);
  });
  set.devFields?.forEach((dev, j) => {
    const value = devRow[j];
    const values = Array.isArray(value) ? value : [value as number | undefined];
    for (let k = 0; k < (dev.count ?? 1); k++) {
      const v = values[k];
      const stored = v === undefined ? dev.type.invalid : Math.round(v * (dev.scale ?? 1));
      writer.pushInt(stored, dev.type.size);
    }
  });
}

/**
 * Drop the fields no row actually carries.
 *
 * A field every row left empty is removed from the definition altogether, so a
 * row with no strap describes no heart-rate field at all rather than a column
 * of invalid sentinels (AC2.5). Gaps within a retained field still write the
 * sentinel, which a reader reports as absent rather than as zero.
 */
function withoutEmptyFields(fields: FieldSpec[], rows: Row[]): { fields: FieldSpec[]; rows: Row[] } {
  const kept = fields
    .map((field, i) => ({ field, i }))
    .filter(({ i }) => rows.some((row) => row[i] !== undefined));
  return {
    fields: kept.map(({ field }) => field),
    rows: rows.map((row) => kept.map(({ i }) => row[i])),
  };
}


// ── Records (#1714 FR6–FR8) ─────────────────────────────────────────────────

/**
 * Our own developer fields (developer data index 0). Readers key off the
 * field_name, so a number only has to stay unique on index 0. 0–5 carried the
 * drive mechanics on 1 Hz records before #1714; those now go on the stroke
 * records as the RITA standard's fields (FR7: where RITA defines a field, use
 * RITA's), so 0–5 are retired and never reused.
 */
const DEV_FIELD = {
  // 6 is the session's drag_factor.
  dragFactor: 6,
  // #1109 D2 — curve shape, on records that carry a RITA curve only.
  rectangleIndex: 7,    // % (uint8)
  peakPosition: 8,      // % of the drive (uint8)
  catchGradient: 9,     // % of the drive (uint8)
  finishPlateau: 10,    // % of the drive (uint8)
  // #1714 FR7 — no FIT or RITA field for these.
  calorieBurnRate: 11,  // kcal/h on a stroke record (uint16)
  recoveryHeartRate: 12,// bpm, session (uint8): the PM5's heart rate a minute after the row
  ergMachineType: 13,   // session (uint8): the PM5's machine type, 0 = RowErg
  restTime: 14,         // s, session (uint32, scale 1000)
  restDistance: 15,     // m, session (uint16)
} as const;

/** #1109 D2 — the four shape measures beside each RITA curve, as whole per cent. */
const SHAPE_DEV_FIELDS: DevFieldSpec[] = [
  { num: DEV_FIELD.rectangleIndex, devDataIndex: 0, type: BASE.uint8, scale: 100 },
  { num: DEV_FIELD.peakPosition, devDataIndex: 0, type: BASE.uint8, scale: 100 },
  { num: DEV_FIELD.catchGradient, devDataIndex: 0, type: BASE.uint8, scale: 100 },
  { num: DEV_FIELD.finishPlateau, devDataIndex: 0, type: BASE.uint8, scale: 100 },
];

function shapeRow(placed: RecordCurve): DevRow {
  const s = placed.shape;
  return [s?.rectangleIndex, s?.peakPosition, s?.catchGradient, s?.finishPlateau];
}

/** Developer data index of the RITA rowing standard's fields; ours are index 0. */
const RITA_DEV_INDEX = 1;

/**
 * The RITA per-stroke fields, in the order a stroke's values are listed.
 * Units per the standard: mm, ms, N with scale 10, J.
 */
const RITA_STROKE_FIELDS: DevFieldSpec[] = [
  { num: RITA_FIELD.driveLength, devDataIndex: RITA_DEV_INDEX, type: BASE.uint16, scale: 1000 },
  { num: RITA_FIELD.strokeDriveTime, devDataIndex: RITA_DEV_INDEX, type: BASE.uint16, scale: 1000 },
  { num: RITA_FIELD.dragFactor, devDataIndex: RITA_DEV_INDEX, type: BASE.uint16 },
  { num: RITA_FIELD.strokeRecoveryTime, devDataIndex: RITA_DEV_INDEX, type: BASE.uint16, scale: 1000 },
  { num: RITA_FIELD.averageDriveForce, devDataIndex: RITA_DEV_INDEX, type: BASE.uint16, scale: CURVE_SCALE },
  { num: RITA_FIELD.peakDriveForce, devDataIndex: RITA_DEV_INDEX, type: BASE.uint16, scale: CURVE_SCALE },
  { num: RITA_FIELD.strokeWork, devDataIndex: RITA_DEV_INDEX, type: BASE.uint16 },
];

/** On stroke records only: the stroke's milliseconds past the record's whole second. */
const TIMESTAMP_MS_FIELD: DevFieldSpec = { num: RITA_FIELD.timestampMs, devDataIndex: RITA_DEV_INDEX, type: BASE.uint16 };
const CALORIE_BURN_FIELD: DevFieldSpec = { num: DEV_FIELD.calorieBurnRate, devDataIndex: 0, type: BASE.uint16 };

/** Native record fields, FIT profile numbers (checked against @garmin/fitsdk's Profile). */
const RECORD_FIELDS: FieldSpec[] = [
  { num: 253, type: BASE.uint32 },             // timestamp
  { num: 0, type: BASE.sint32 },               // positionLat
  { num: 1, type: BASE.sint32 },               // positionLong
  { num: 5, type: BASE.uint32, scale: 100 },   // distance
  { num: 3, type: BASE.uint8 },                // heartRate
  { num: 4, type: BASE.uint8 },                // cadence
  { num: 7, type: BASE.uint16 },               // power
  { num: 6, type: BASE.uint16, scale: 1000 },  // speed
  { num: 10, type: BASE.uint8 },               // resistance — #1714 FR6, FTMS level
  { num: 19, type: BASE.uint32 },              // totalCycles — strokes so far
  { num: 33, type: BASE.uint16 },              // calories — kcal so far
  { num: 87, type: BASE.uint16, scale: 100 },  // cycleLength16 — metres this stroke
];

/**
 * Keep only developer fields some row actually carries, so a row on an FTMS
 * rower (no drive mechanics) does not describe empty columns. Mirrors
 * `withoutEmptyFields` for native fields.
 */
function withoutEmptyDevFields(fields: DevFieldSpec[], rows: DevRow[]): { fields: DevFieldSpec[]; rows: DevRow[] } {
  const kept = fields
    .map((field, i) => ({ field, i }))
    .filter(({ i }) => rows.some((row) => row[i] !== undefined));
  return {
    fields: kept.map(({ field }) => field),
    rows: rows.map((row) => kept.map(({ i }) => row[i])),
  };
}

/**
 * The RITA standard's curve fields on a record (#1137 FIT follow-up). The
 * curve's values are written already scaled (`storedCurveValue`: N × 10,
 * negatives to 0, clipped below 65535), so its spec carries no write-time
 * scale; the field_description still declares scale 10 for readers.
 */
function ritaCurveFields(pointCount: number): DevFieldSpec[] {
  return [
    { num: RITA_FIELD.handleForceCurve, devDataIndex: RITA_DEV_INDEX, type: BASE.uint16, count: pointCount },
    { num: RITA_FIELD.abscissaType, devDataIndex: RITA_DEV_INDEX, type: BASE.uint8 },
    { num: RITA_FIELD.sampleInterval, devDataIndex: RITA_DEV_INDEX, type: BASE.uint16 },
    { num: RITA_FIELD.pointCount, devDataIndex: RITA_DEV_INDEX, type: BASE.uint8 },
  ];
}

function ritaCurveRow(placed: RecordCurve): DevRow {
  return [
    placed.curve.map(storedCurveValue),
    placed.abscissaType,
    placed.sampleInterval,
    placed.curve.length,
  ];
}

/** One kind of record on the timeline: its fields, its rows, and where they go. */
interface RecordGroup {
  fields: FieldSpec[];
  devFields: DevFieldSpec[];
  rows: Row[];
  devRows: DevRow[];
  /** Index into the timeline of each row. */
  at: number[];
}

interface BuiltRecords {
  samples: RecordGroup;
  strokes: RecordGroup;
  /** Curves by timeline index. */
  curves: Map<number, RecordCurve>;
  /** Points per curve in this file (every curve shares the array size). */
  pointCount: number;
  /** Timeline length. */
  count: number;
}

/** The drive mechanics a stroke or a pre-#1714 sample carries, in RITA_STROKE_FIELDS order. */
function mechanics(m: {
  driveLength?: number | undefined;
  driveTime?: number | undefined;
  dragFactor?: number | undefined;
  recoveryTime?: number | undefined;
  averageForce?: number | undefined;
  peakForce?: number | undefined;
  work?: number | undefined;
}): DevRow {
  return [m.driveLength, m.driveTime, m.dragFactor, m.recoveryTime, m.averageForce, m.peakForce, m.work];
}

function group(fields: FieldSpec[], devFields: DevFieldSpec[], rows: Row[], devRows: DevRow[], at: number[]): RecordGroup {
  const native = withoutEmptyFields(fields, rows);
  const dev = withoutEmptyDevFields(devFields, devRows);
  return { fields: native.fields, devFields: dev.fields, rows: native.rows, devRows: dev.rows, at };
}

/**
 * The record timeline (#1714 FR8, D1 decided 2026-12-30: option a): a
 * record every second from the 1 Hz samples, and a record for every stroke
 * at its own time with its mechanics. A row saved before #1714 has no
 * strokes; its mechanics stay on the 1 Hz records, as the RITA fields.
 */
function buildRecords(session: WorkoutSession, startTime: Date): BuiltRecords {
  const strokes = session.strokes ?? [];
  const timeline = recordTimeline(session.samples, strokes);
  const fromSamples = strokes.length === 0;
  const startMs = startTime.getTime();
  const sampleRows: Row[] = [];
  const sampleDev: DevRow[] = [];
  const sampleAt: number[] = [];
  const strokeRows: Row[] = [];
  const strokeDev: DevRow[] = [];
  const strokeAt: number[] = [];
  // Records placeForceCurves can read drive length and time from.
  const curveTargets: ActivitySample[] = [];
  const curveTargetAt: number[] = [];
  timeline.forEach((entry, index) => {
    if (entry.kind === 'sample') {
      const s = entry.sample;
      sampleRows.push([
        toFitTimestamp(new Date(startMs + s.t * 1000)),
        toSemicircles(s.lat),
        toSemicircles(s.lng),
        s.distance,
        s.heartRate,
        s.cadence,
        s.power,
        speedFromPace(s.pace),
        s.resistanceLevel,
        s.strokeCount,
        s.calories,
        undefined,
      ]);
      sampleDev.push(fromSamples
        ? mechanics({
          driveLength: s.driveLength,
          driveTime: s.driveTime,
          recoveryTime: s.strokeRecoveryTime,
          averageForce: s.averageDriveForce,
          peakForce: s.peakDriveForce,
          work: s.workPerStroke,
        })
        : []);
      sampleAt.push(index);
      if (fromSamples) {
        curveTargets.push(s);
        curveTargetAt.push(index);
      }
      return;
    }
    const k = entry.stroke;
    const { whole, ms } = splitSeconds(k.t);
    strokeRows.push([
      toFitTimestamp(new Date(startMs + whole * 1000)),
      undefined,
      undefined,
      k.d,
      k.heartRate,
      k.spm,
      k.power,
      speedFromPace(k.pace),
      k.resistance,
      k.count,
      undefined,
      k.strokeDistance,
    ]);
    strokeDev.push([ms, ...mechanics(k), k.caloriesPerHour]);
    strokeAt.push(index);
    curveTargets.push({ t: k.t, distance: k.d, driveLength: k.driveLength, driveTime: k.driveTime });
    curveTargetAt.push(index);
  });
  const placed = placeForceCurves(curveTargets, session.forceCurves ?? [], fromSamples ? 'first-after' : 'nearest');
  return {
    samples: group(RECORD_FIELDS, fromSamples ? RITA_STROKE_FIELDS : [], sampleRows, sampleDev, sampleAt),
    strokes: group(RECORD_FIELDS, [TIMESTAMP_MS_FIELD, ...RITA_STROKE_FIELDS, CALORIE_BURN_FIELD], strokeRows, strokeDev, strokeAt),
    curves: new Map(placed.map((p) => [curveTargetAt[p.recordIndex] ?? -1, p])),
    pointCount: placed[0]?.curve.length ?? 0,
    count: timeline.length,
  };
}

/** Every developer field the records use, curve fields included. */
function recordDevFields(built: BuiltRecords): DevFieldSpec[] {
  const all = [...built.samples.devFields, ...built.strokes.devFields];
  if (built.curves.size > 0) all.push(...SHAPE_DEV_FIELDS, ...ritaCurveFields(built.pointCount));
  return all;
}

/**
 * Write the timeline. Each kind of record has its own local message type —
 * 0 a 1 Hz record, 1 a stroke record, 2 and 3 the same carrying a curve — so
 * no record carries another kind's empty columns.
 */
function writeRecords(writer: ByteWriter, built: BuiltRecords): void {
  const curveFields = [...SHAPE_DEV_FIELDS, ...ritaCurveFields(built.pointCount)];
  const kinds = [built.samples, built.strokes].map((g, local) => ({
    g,
    local,
    plain: { globalNum: MESG.record, fields: g.fields, devFields: g.devFields },
    curved: { globalNum: MESG.record, fields: g.fields, devFields: [...g.devFields, ...curveFields] },
  }));
  const where = new Map<number, { kind: (typeof kinds)[number]; row: number }>();
  for (const kind of kinds) {
    if (kind.g.rows.length === 0) continue;
    writeDefinition(writer, kind.local, kind.plain);
    if (built.curves.size > 0) writeDefinition(writer, kind.local + 2, kind.curved);
    kind.g.at.forEach((index, row) => where.set(index, { kind, row }));
  }
  for (let index = 0; index < built.count; index++) {
    const spot = where.get(index);
    if (!spot) continue;
    const { kind, row } = spot;
    const own = kind.g.devRows[row] ?? [];
    const placed = built.curves.get(index);
    if (placed) {
      writeData(writer, kind.local + 2, kind.curved, kind.g.rows[row] ?? [], [...own, ...shapeRow(placed), ...ritaCurveRow(placed)]);
    } else {
      writeData(writer, kind.local, kind.plain, kind.g.rows[row] ?? [], own);
    }
  }
}

// ── Developer field declarations ────────────────────────────────────────────

/**
 * The header messages every FIT reader needs before a developer field
 * appears in a definition: one developer_data_id per index, then one
 * field_description per field.
 *
 * `application_id` is an opaque 16-byte handle the reader uses to tell our
 * dev fields from another app's with the same number. It just has to be
 * stable across every file we emit.
 */
const APPLICATION_ID = [
  // "VROWVIRTUALROWR1" — static ASCII, 16 bytes.
  0x56, 0x52, 0x4f, 0x57, 0x56, 0x49, 0x52, 0x54, 0x55, 0x41, 0x4c, 0x52, 0x4f, 0x57, 0x52, 0x31,
] as const;

/**
 * One developer_data_id message. `application_id` is profile field 1 (it
 * used to be written as field 3, which collided with developer_data_index
 * and left readers without the id). `application_version` (field 4) is
 * written when given: the RITA standard puts its protocol version there.
 */
function writeDeveloperDataId(
  writer: ByteWriter,
  applicationId: readonly number[] = APPLICATION_ID,
  devDataIndex = 0,
  applicationVersion?: number,
): void {
  const hasVersion = applicationVersion !== undefined;
  writer.push(0x40, 0x00, 0x00);
  writer.pushInt(MESG.developerDataId, 2);
  writer.push(hasVersion ? 3 : 2);
  writer.push(1, 16, 0x0d);              // application_id: byte[16]
  writer.push(3, 1, 0x02);               // developer_data_index: uint8
  if (hasVersion) writer.push(4, 4, BASE.uint32.id); // application_version: uint32
  writer.push(0x00);
  for (const b of applicationId) writer.push(b);
  writer.push(devDataIndex);
  if (hasVersion) writer.pushInt(applicationVersion, 4);
}

/**
 * One field_description: what a reader shows for a developer field. Names
 * drive how intervals.icu labels its streams, so they are short and stable;
 * RITA's are the standard's own names. `scale` is declared for readers; the
 * value on the wire is already scaled.
 */
interface DevFieldDescription {
  devDataIndex: number;
  fieldNum: number;
  baseType: BaseType;
  name: string;
  units: string;
  scale?: number;
}

const DEV_DESCRIPTIONS: DevFieldDescription[] = [
  { devDataIndex: 0, fieldNum: DEV_FIELD.dragFactor, baseType: BASE.uint8, name: 'drag_factor', units: '' },
  { devDataIndex: 0, fieldNum: DEV_FIELD.rectangleIndex, baseType: BASE.uint8, name: 'rectangle_index', units: '%' },
  { devDataIndex: 0, fieldNum: DEV_FIELD.peakPosition, baseType: BASE.uint8, name: 'peak_position', units: '%' },
  { devDataIndex: 0, fieldNum: DEV_FIELD.catchGradient, baseType: BASE.uint8, name: 'catch_gradient', units: '%' },
  { devDataIndex: 0, fieldNum: DEV_FIELD.finishPlateau, baseType: BASE.uint8, name: 'finish_plateau', units: '%' },
  { devDataIndex: 0, fieldNum: DEV_FIELD.calorieBurnRate, baseType: BASE.uint16, name: 'calorie_burn_rate', units: 'kcal/h' },
  { devDataIndex: 0, fieldNum: DEV_FIELD.recoveryHeartRate, baseType: BASE.uint8, name: 'recovery_heart_rate', units: 'bpm' },
  { devDataIndex: 0, fieldNum: DEV_FIELD.ergMachineType, baseType: BASE.uint8, name: 'erg_machine_type', units: '' },
  { devDataIndex: 0, fieldNum: DEV_FIELD.restTime, baseType: BASE.uint32, name: 'rest_time', units: 's', scale: 1000 },
  { devDataIndex: 0, fieldNum: DEV_FIELD.restDistance, baseType: BASE.uint16, name: 'rest_distance', units: 'm' },
  { devDataIndex: RITA_DEV_INDEX, fieldNum: RITA_FIELD.driveLength, baseType: BASE.uint16, name: 'DriveLength', units: 'mm' },
  { devDataIndex: RITA_DEV_INDEX, fieldNum: RITA_FIELD.strokeDriveTime, baseType: BASE.uint16, name: 'StrokeDriveTime', units: 'ms' },
  { devDataIndex: RITA_DEV_INDEX, fieldNum: RITA_FIELD.dragFactor, baseType: BASE.uint16, name: 'DragFactor', units: '' },
  { devDataIndex: RITA_DEV_INDEX, fieldNum: RITA_FIELD.strokeRecoveryTime, baseType: BASE.uint16, name: 'StrokeRecoveryTime', units: 'ms' },
  { devDataIndex: RITA_DEV_INDEX, fieldNum: RITA_FIELD.averageDriveForce, baseType: BASE.uint16, name: 'AverageDriveForce', units: 'N', scale: CURVE_SCALE },
  { devDataIndex: RITA_DEV_INDEX, fieldNum: RITA_FIELD.peakDriveForce, baseType: BASE.uint16, name: 'PeakDriveForce', units: 'N', scale: CURVE_SCALE },
  { devDataIndex: RITA_DEV_INDEX, fieldNum: RITA_FIELD.strokeWork, baseType: BASE.uint16, name: 'StrokeWork', units: 'J' },
  { devDataIndex: RITA_DEV_INDEX, fieldNum: RITA_FIELD.timestampMs, baseType: BASE.uint16, name: 'TimestampMs', units: 'ms' },
  { devDataIndex: RITA_DEV_INDEX, fieldNum: RITA_FIELD.handleForceCurve, baseType: BASE.uint16, name: 'HandleForceCurve', units: 'N', scale: CURVE_SCALE },
  { devDataIndex: RITA_DEV_INDEX, fieldNum: RITA_FIELD.abscissaType, baseType: BASE.uint8, name: 'InstrokeAbscissaType', units: '' },
  { devDataIndex: RITA_DEV_INDEX, fieldNum: RITA_FIELD.sampleInterval, baseType: BASE.uint16, name: 'InstrokeSampleInterval', units: '' },
  { devDataIndex: RITA_DEV_INDEX, fieldNum: RITA_FIELD.pointCount, baseType: BASE.uint8, name: 'InstrokePointCount', units: '' },
];

/** Encode a text string as a null-terminated fixed-length byte array. */
function encodeFitString(text: string, size: number): number[] {
  const bytes = new Array<number>(size).fill(0);
  for (let i = 0; i < Math.min(text.length, size - 1); i++) bytes[i] = text.charCodeAt(i) & 0xff;
  return bytes;
}

/** developer_data_id and field_description for every developer field used. */
function writeDeveloperDeclarations(writer: ByteWriter, used: readonly DevFieldSpec[]): void {
  const key = (index: number, num: number): string => `${index}:${num}`;
  const usedKeys = new Set(used.map((d) => key(d.devDataIndex, d.num)));
  const descriptions = DEV_DESCRIPTIONS.filter((d) => usedKeys.has(key(d.devDataIndex, d.fieldNum)));
  if (descriptions.length === 0) return;
  if (descriptions.some((d) => d.devDataIndex === 0)) writeDeveloperDataId(writer);
  if (descriptions.some((d) => d.devDataIndex === RITA_DEV_INDEX)) {
    writeDeveloperDataId(writer, RITA_APPLICATION_ID, RITA_DEV_INDEX, RITA_PROTOCOL_VERSION);
  }
  const NAME_LEN = 24;
  const UNITS_LEN = 16;
  writer.push(0x40, 0x00, 0x00);
  writer.pushInt(MESG.fieldDescription, 2);
  writer.push(6);
  writer.push(0, 1, 0x02);              // developer_data_index: uint8
  writer.push(1, 1, 0x02);              // field_definition_number: uint8
  writer.push(2, 1, 0x02);              // fit_base_type_id: uint8
  writer.push(3, NAME_LEN, 0x07);       // field_name: string
  writer.push(6, 1, 0x02);              // scale: uint8
  writer.push(8, UNITS_LEN, 0x07);      // units: string
  for (const d of descriptions) {
    writer.push(0x00);
    writer.push(d.devDataIndex);
    writer.push(d.fieldNum);
    writer.push(d.baseType.id);
    writer.push(...encodeFitString(d.name, NAME_LEN));
    writer.push(d.scale ?? BASE.uint8.invalid);
    writer.push(...encodeFitString(d.units, UNITS_LEN));
  }
}

// ── Laps ────────────────────────────────────────────────────────────────────

/**
 * Strokes taken between times `fromT` and `toT`, read from the sampler's
 * cumulative stroke-count values (issue #999 FR3). The count can be absent
 * on early samples (FTMS, PM5 pre-first-stroke) — those gaps collapse to a
 * zero-length delta rather than a negative one.
 */
function strokesBetween(samples: ActivitySample[], fromT: number, toT: number): number | undefined {
  const inWindow = samples.filter((s) => s.strokeCount !== undefined && s.t <= toT && s.t > fromT);
  if (inWindow.length === 0) return undefined;
  const last = inWindow[inWindow.length - 1]!.strokeCount!;
  // The sample just before the window, if any, sets the floor. If none, use 0.
  const before = samples.filter((s) => s.strokeCount !== undefined && s.t <= fromT);
  const first = before.length > 0 ? before[before.length - 1]!.strokeCount! : 0;
  return Math.max(0, last - first);
}

/**
 * Time-weighted mean of `pick(sample)` across `samples` in [fromT, toT].
 * Uses the gap between adjacent sample times as the weight, so a stretch
 * where a value is held for 30 s counts thirty times a one-second read.
 * Returns `undefined` when no sample in the window has the field.
 */
function timeWeightedMean(
  samples: ActivitySample[],
  fromT: number,
  toT: number,
  pick: (s: ActivitySample) => number | undefined,
): number | undefined {
  const inWindow = samples.filter((s) => s.t >= fromT && s.t <= toT);
  if (inWindow.length === 0) return undefined;
  let weightedSum = 0;
  let totalWeight = 0;
  for (let i = 0; i < inWindow.length; i++) {
    const value = pick(inWindow[i]!);
    if (value === undefined || !Number.isFinite(value)) continue;
    const prevT = i === 0 ? fromT : inWindow[i - 1]!.t;
    const weight = Math.max(0, inWindow[i]!.t - prevT);
    weightedSum += value * weight;
    totalWeight += weight;
  }
  if (totalWeight === 0) {
    // All samples fell on a single instant — straight mean.
    const values = inWindow
      .map(pick)
      .filter((v): v is number => v !== undefined && Number.isFinite(v));
    if (values.length === 0) return undefined;
    return values.reduce((a, b) => a + b, 0) / values.length;
  }
  return weightedSum / totalWeight;
}

/** A heart rate something measured: 0 means no belt, so it is left out. */
function measured(bpm: number | undefined): number | undefined {
  return bpm !== undefined && bpm > 0 ? bpm : undefined;
}

/** What one lap covers, as the lap message carries it. */
interface Lap {
  startT: number;
  endT: number;
  distance: number;
  pace?: number | undefined;
  power?: number | undefined;
  heartRate?: number | undefined;
  /** Strokes taken on this lap (issue #999 FR3 / D4(b) — FIT native field). */
  totalStrokes?: number | undefined;
  /** Every lap says active or rest (#1125 FR4; the RITA standard requires it, #1714). */
  intensity: 'active' | 'rest';
  /** #1714 FR6 — native lap totals. */
  totals: WindowTotals;
  cadence?: number | undefined;
  calories?: number | undefined;
}

/**
 * Laps on a row:
 *
 * - #1714 FR9 (D2 decided 2026-12-30: option a): the PM5's own split
 *   records when it sent any, work and rest laps at the PM5's times.
 * - A structured workout with recorded `intervalBoundaries`: one lap per
 *   segment, active or rest (#1125 FR4).
 * - A race: the paddle up, the race, the row after it (#1410 FR5).
 * - Otherwise the 500 m splits, the tail past the last kept as a partial
 *   lap when it is ≥ 1 m (#1125 FR2).
 *
 * Lap pace is the lap's own distance over time; power and heart rate are
 * time-weighted averages over its samples (#1125 FR3).
 */
function buildLaps(session: WorkoutSession): Lap[] {
  const fromPm5 = pm5Laps(session);
  if (fromPm5.length > 0) {
    return fromPm5.map((l) => {
      const lap = makeLap(session, l.start, l.end, l.distance, l.intensity);
      lap.pace = l.pace ?? lap.pace;
      lap.power = l.power ?? lap.power;
      lap.heartRate = measured(l.heartRate) ?? lap.heartRate;
      lap.cadence = l.cadence ?? lap.cadence;
      lap.calories = l.calories ?? lap.calories;
      return lap;
    });
  }
  const useIntervals =
    !!session.structuredWorkoutId &&
    !!session.intervalBoundaries &&
    session.intervalBoundaries.length > 0;
  const race = !useIntervals && session.race && session.race.endSeconds > session.race.startSeconds ? session.race : null;
  const boundaries: Array<{ time: number; distance: number; intensity?: 'active' | 'rest'; snap?: Split }> = useIntervals
    ? session.intervalBoundaries!.map((b) => ({ time: b.time, distance: b.distance, intensity: b.intensity }))
    : race
      ? [
          ...(race.startSeconds >= 1 ? [{ time: race.startSeconds, distance: race.startDistance }] : []),
          { time: race.endSeconds, distance: race.endDistance },
        ]
      : session.splits.map((s) => ({ time: s.time, distance: s.distance, snap: s }));

  if (boundaries.length === 0) {
    const whole = makeLap(session, -1, session.duration, session.distance, 'active');
    whole.startT = 0;
    whole.pace = session.averagePace || undefined;
    whole.heartRate = session.heartRateAvg;
    return [whole];
  }

  const laps: Lap[] = [];
  let previousTime = 0;
  let previousDistance = 0;
  for (const b of boundaries) {
    const lap = makeLap(session, previousTime, b.time, b.distance - previousDistance, b.intensity ?? 'active');
    if (b.snap) {
      if (lap.heartRate === undefined) lap.heartRate = measured(b.snap.heartRate);
      if (lap.power === undefined) lap.power = b.snap.power;
    }
    laps.push(lap);
    previousTime = b.time;
    previousDistance = b.distance;
  }
  const tailDistance = session.distance - previousDistance;
  const tailSeconds = session.duration - previousTime;
  if (tailDistance >= 1 && tailSeconds > 0) {
    laps.push(makeLap(session, previousTime, session.duration, tailDistance, 'active'));
  }
  return laps;
}

function makeLap(
  session: WorkoutSession,
  fromT: number,
  toT: number,
  distance: number,
  intensity: 'active' | 'rest',
): Lap {
  const elapsedSeconds = toT - fromT;
  // Lap pace is the lap's own average: distance rowed divided by time taken,
  // scaled to seconds per 500 m, as the PM5 reports per split.
  const pace =
    distance > 0 && elapsedSeconds > 0
      ? Math.round(((elapsedSeconds * 500) / distance) * 10) / 10
      : undefined;
  const avgPower = timeWeightedMean(session.samples, fromT, toT, (s) => s.power);
  const avgHr = timeWeightedMean(session.samples, fromT, toT, (s) => s.heartRate);
  const totals = windowTotals(session, fromT, toT, distance);
  return {
    startT: fromT,
    endT: toT,
    distance,
    pace,
    power: avgPower !== undefined ? Math.round(avgPower) : undefined,
    heartRate: avgHr !== undefined ? Math.round(avgHr) : undefined,
    totalStrokes: totals.strokes ?? strokesBetween(session.samples, fromT, toT),
    intensity,
    totals,
    cadence: totals.averageCadence,
    calories: totals.calories,
  };
}

/** FIT intensity enum (lap field 23): active=0, rest=1. */
const INTENSITY = { active: 0, rest: 1 } as const;

function buildLapMessages(laps: Lap[], startTime: Date): MessageSet {
  const fields: FieldSpec[] = [
    { num: 254, type: BASE.uint16 },              // messageIndex
    { num: 253, type: BASE.uint32 },              // timestamp
    { num: 2, type: BASE.uint32 },                // startTime
    { num: 0, type: BASE.enum },                  // event
    { num: 1, type: BASE.enum },                  // eventType
    { num: 7, type: BASE.uint32, scale: 1000 },   // totalElapsedTime
    { num: 8, type: BASE.uint32, scale: 1000 },   // totalTimerTime
    { num: 9, type: BASE.uint32, scale: 100 },    // totalDistance
    { num: 13, type: BASE.uint16, scale: 1000 },  // avgSpeed
    { num: 15, type: BASE.uint8 },                // avgHeartRate
    { num: 19, type: BASE.uint16 },               // avgPower
    { num: 10, type: BASE.uint32 },               // totalCycles — strokes on a rowing lap
    { num: 25, type: BASE.enum },                 // sport
    { num: 39, type: BASE.enum },                 // subSport
    { num: 23, type: BASE.enum },                 // intensity — #1125 FR4
    // #1714 FR6 — native totals.
    { num: 11, type: BASE.uint16 },               // totalCalories
    { num: 16, type: BASE.uint8 },                // maxHeartRate
    { num: 63, type: BASE.uint8 },                // minHeartRate
    { num: 17, type: BASE.uint8 },                // avgCadence
    { num: 18, type: BASE.uint8 },                // maxCadence
    { num: 20, type: BASE.uint16 },               // maxPower
    { num: 41, type: BASE.uint32 },               // totalWork, J
    { num: 37, type: BASE.uint16, scale: 100 },   // avgStrokeDistance, m
  ];
  const startMs = startTime.getTime();
  const rows: Row[] = laps.map((lap, index) => {
    const seconds = lap.endT - lap.startT;
    return [
      index,
      toFitTimestamp(new Date(startMs + lap.endT * 1000)),
      toFitTimestamp(new Date(startMs + lap.startT * 1000)),
      EVENT_LAP,
      EVENT_TYPE_STOP,
      seconds,
      seconds,
      lap.distance,
      speedFromPace(lap.pace),
      lap.heartRate,
      lap.power,
      lap.totalStrokes,
      SPORT_ROWING,
      SUB_SPORT_INDOOR_ROWING,
      INTENSITY[lap.intensity],
      lap.calories,
      lap.totals.maxHeartRate,
      lap.totals.minHeartRate,
      lap.cadence,
      lap.totals.maxCadence,
      lap.totals.maxPower,
      lap.totals.totalWork,
      lap.totals.averageStrokeDistance,
    ];
  });
  return { globalNum: MESG.lap, ...withoutEmptyFields(fields, rows) };
}

// ── Session ─────────────────────────────────────────────────────────────────

function buildSessionMessage(
  session: WorkoutSession,
  start: Date,
  end: Date,
  lapCount: number,
): { set: MessageSet; devRows: DevRow[] } {
  const totals = windowTotals(session, -1, Number.POSITIVE_INFINITY, session.distance);
  const totalStrokes = totals.strokes ?? strokesBetween(session.samples, -1, session.duration);
  const summary = session.deviceSummary;
  // 0x003A's interval rest time is the rest per interval, not the total.
  const restTime = sumOf(session.deviceSplits?.map((s) => s.restTime));
  const restDistance = summary?.totalRestDistance
    ?? sumOf(session.deviceSplits?.map((s) => s.restDistance));
  const devAll: DevFieldSpec[] = [
    { num: DEV_FIELD.dragFactor, devDataIndex: 0, type: BASE.uint8 },
    { num: DEV_FIELD.recoveryHeartRate, devDataIndex: 0, type: BASE.uint8 },
    { num: DEV_FIELD.ergMachineType, devDataIndex: 0, type: BASE.uint8 },
    { num: DEV_FIELD.restTime, devDataIndex: 0, type: BASE.uint32, scale: 1000 },
    { num: DEV_FIELD.restDistance, devDataIndex: 0, type: BASE.uint16 },
  ];
  const recovery = summary?.recoveryHeartRate;
  const dev = withoutEmptyDevFields(devAll, [[
    session.dragFactor,
    recovery !== undefined && recovery > 0 && recovery < 255 ? recovery : undefined,
    summary?.ergMachineType,
    restTime !== undefined && restTime > 0 ? restTime : undefined,
    restDistance !== undefined && restDistance > 0 ? restDistance : undefined,
  ]]);
  const fields: FieldSpec[] = [
    { num: 254, type: BASE.uint16 },              // messageIndex
    { num: 253, type: BASE.uint32 },              // timestamp
    { num: 2, type: BASE.uint32 },                // startTime
    { num: 0, type: BASE.enum },                  // event
    { num: 1, type: BASE.enum },                  // eventType
    { num: 5, type: BASE.enum },                  // sport
    { num: 6, type: BASE.enum },                  // subSport
    { num: 7, type: BASE.uint32, scale: 1000 },   // totalElapsedTime
    { num: 8, type: BASE.uint32, scale: 1000 },   // totalTimerTime
    { num: 9, type: BASE.uint32, scale: 100 },    // totalDistance
    { num: 10, type: BASE.uint32 },               // totalStrokes
    { num: 11, type: BASE.uint16 },               // totalCalories
    { num: 14, type: BASE.uint16, scale: 1000 },  // avgSpeed
    { num: 16, type: BASE.uint8 },                // avgHeartRate
    { num: 17, type: BASE.uint8 },                // maxHeartRate
    { num: 18, type: BASE.uint8 },                // avgCadence
    { num: 20, type: BASE.uint16 },               // avgPower
    { num: 25, type: BASE.uint16 },               // firstLapIndex
    { num: 26, type: BASE.uint16 },               // numLaps
    // #1714 FR6 — native totals.
    { num: 64, type: BASE.uint8 },                // minHeartRate
    { num: 19, type: BASE.uint8 },                // maxCadence
    { num: 21, type: BASE.uint16 },               // maxPower
    { num: 48, type: BASE.uint32 },               // totalWork, J
    { num: 42, type: BASE.uint16, scale: 100 },   // avgStrokeDistance, m
  ];
  const row: Row = [
    0,
    toFitTimestamp(end),
    toFitTimestamp(start),
    EVENT_SESSION,
    EVENT_TYPE_STOP,
    SPORT_ROWING,
    SUB_SPORT_INDOOR_ROWING,
    session.duration,
    session.duration,
    session.distance,
    totalStrokes,
    session.calories || undefined,
    speedFromPace(session.averagePace || undefined),
    session.heartRateAvg,
    session.heartRateMax,
    averageOf(session.samples, (sample) => sample.cadence),
    averageOf(session.samples, (sample) => sample.power),
    0,
    lapCount,
    totals.minHeartRate,
    totals.maxCadence,
    totals.maxPower,
    totals.totalWork,
    totalStrokes && session.distance > 0 ? session.distance / totalStrokes : undefined,
  ];
  // The first nineteen fields are always written, as before #1714.
  const extra = withoutEmptyFields(fields.slice(19), [row.slice(19)]);
  const set: MessageSet = {
    globalNum: MESG.session,
    fields: [...fields.slice(0, 19), ...extra.fields],
    rows: [[...row.slice(0, 19), ...(extra.rows[0] ?? [])]],
    devFields: dev.fields.length > 0 ? dev.fields : undefined,
  };
  return { set, devRows: dev.fields.length > 0 ? dev.rows : [] };
}

function sumOf(values: ReadonlyArray<number | undefined> | undefined): number | undefined {
  const real = (values ?? []).filter((v): v is number => v !== undefined && Number.isFinite(v));
  return real.length > 0 ? real.reduce((a, b) => a + b, 0) : undefined;
}

// ── device_info and hrv (#1714 FR10) ────────────────────────────────────────

const DEVICE_NAME_LEN = 32;

/**
 * One device_info per device: the app as creator, then the rower and strap.
 * Strings make the definition's size fixed per file, so every row shares one.
 */
function writeDeviceInfo(writer: ByteWriter, rows: readonly DeviceInfoRow[], at: Date): void {
  writer.push(0x40, 0x00, 0x00);
  writer.pushInt(MESG.deviceInfo, 2);
  writer.push(9);
  writer.push(253, 4, BASE.uint32.id);           // timestamp
  writer.push(0, 1, BASE.uint8.id);              // device_index
  writer.push(1, 1, BASE.uint8.id);              // device_type (ble_device_type when BLE)
  writer.push(2, 2, BASE.uint16.id);             // manufacturer
  writer.push(3, 4, BASE.uint32z.id);            // serial_number
  writer.push(4, 2, BASE.uint16.id);             // product
  writer.push(25, 1, BASE.enum.id);              // source_type
  writer.push(27, DEVICE_NAME_LEN, 0x07);        // product_name
  writer.push(19, DEVICE_NAME_LEN, 0x07);        // descriptor
  const ts = toFitTimestamp(at);
  for (const r of rows) {
    writer.push(0x00);
    writer.pushInt(ts, 4);
    writer.push(r.deviceIndex);
    writer.push(r.deviceType ?? BASE.uint8.invalid);
    writer.pushInt(r.manufacturer, 2);
    writer.pushInt(r.serialNumber ?? BASE.uint32z.invalid, 4);
    writer.pushInt(r.product ?? BASE.uint16.invalid, 2);
    writer.push(r.sourceType);
    writer.push(...encodeFitString(r.productName, DEVICE_NAME_LEN));
    writer.push(...encodeFitString(r.descriptor ?? '', DEVICE_NAME_LEN));
  }
}

/** The strap's RR intervals as hrv messages, five seconds-valued intervals each. */
function writeHrv(writer: ByteWriter, chunks: ReadonlyArray<ReadonlyArray<number | undefined>>): void {
  if (chunks.length === 0) return;
  writer.push(0x40, 0x00, 0x00);
  writer.pushInt(MESG.hrv, 2);
  writer.push(1);
  writer.push(0, 2 * HRV_PER_MESSAGE, BASE.uint16.id); // time: uint16[5], s, scale 1000
  for (const chunk of chunks) {
    writer.push(0x00);
    for (const seconds of chunk) {
      writer.pushInt(seconds === undefined ? BASE.uint16.invalid : Math.round(seconds * 1000), 2);
    }
  }
}

// ── The file ────────────────────────────────────────────────────────────────

/**
 * Encode a completed session as a binary FIT Activity file.
 *
 * Pure: given the same session it returns the same bytes, and it touches
 * neither the DOM nor the network (AC2.7).
 */
export function encodeSession(recorded: WorkoutSession): Uint8Array {
  const session = withSessionHeartRate(recorded);
  const start = new Date(session.startTime);
  const end = session.endTime
    ? new Date(session.endTime)
    : new Date(start.getTime() + session.duration * 1000);
  const laps = buildLaps(session);

  const body = new ByteWriter();

  writeMessageSet(body, {
    globalNum: MESG.fileId,
    fields: [
      { num: 0, type: BASE.enum },     // type
      { num: 1, type: BASE.uint16 },   // manufacturer
      { num: 2, type: BASE.uint16 },   // product
      { num: 3, type: BASE.uint32z },  // serialNumber
      { num: 4, type: BASE.uint32 },   // timeCreated
    ],
    rows: [[
      FILE_TYPE_ACTIVITY,
      MANUFACTURER_DEVELOPMENT,
      1,
      sessionIdToSerialNumber(session.id) % 2 ** 32,
      toFitTimestamp(start),
    ]],
  });

  writeDeviceInfo(body, deviceInfoRows(session.devices), start);

  const timerEventFields: FieldSpec[] = [
    { num: 253, type: BASE.uint32 },  // timestamp
    { num: 0, type: BASE.enum },      // event
    { num: 1, type: BASE.enum },      // eventType
  ];
  writeMessageSet(body, {
    globalNum: MESG.event,
    fields: timerEventFields,
    rows: [[toFitTimestamp(start), EVENT_TIMER, EVENT_TYPE_START]],
  });

  // Build records and the session message up front so their developer-field
  // descriptions can be declared before either is written: FIT readers
  // reject a data message that references a developer field they have not
  // yet seen a field_description for.
  const hasRecords = session.samples.length > 0 || (session.strokes?.length ?? 0) > 0;
  const records = hasRecords ? buildRecords(session, start) : null;
  const sessionBuilt = buildSessionMessage(session, start, end, laps.length);
  writeDeveloperDeclarations(body, [
    ...(records ? recordDevFields(records) : []),
    ...(sessionBuilt.set.devFields ?? []),
  ]);

  if (records) writeRecords(body, records);
  writeHrv(body, hrvChunks(session.rrIntervals));

  writeMessageSet(body, {
    globalNum: MESG.event,
    fields: timerEventFields,
    rows: [[toFitTimestamp(end), EVENT_TIMER, EVENT_TYPE_STOP]],
  });

  writeMessageSet(body, buildLapMessages(laps, start));
  writeMessageSet(body, sessionBuilt.set, sessionBuilt.devRows);

  writeMessageSet(body, {
    globalNum: MESG.activity,
    fields: [
      { num: 253, type: BASE.uint32 },             // timestamp
      { num: 0, type: BASE.uint32, scale: 1000 },  // totalTimerTime
      { num: 1, type: BASE.uint16 },               // numSessions
      { num: 2, type: BASE.enum },                 // type
      { num: 3, type: BASE.enum },                 // event
      { num: 4, type: BASE.enum },                 // eventType
    ],
    rows: [[
      toFitTimestamp(end),
      session.duration,
      1,
      ACTIVITY_TYPE_MANUAL,
      EVENT_ACTIVITY,
      EVENT_TYPE_STOP,
    ]],
  });

  return withHeaderAndCrc(body.toUint8Array());
}

/** Prefix the 14-byte header (with its own CRC) and append the file CRC. */
function withHeaderAndCrc(body: Uint8Array): Uint8Array {
  const header = new ByteWriter();
  header.push(14, 0x20);    // header size, protocol version 2.0
  header.pushInt(2189, 2);  // profile version, matching the SDK's 21.89
  header.pushInt(body.length, 4);
  header.push(...Array.from('.FIT', (char) => char.charCodeAt(0)));
  const headerBytes = header.toUint8Array();

  const file = new ByteWriter();
  file.append(headerBytes);
  file.pushInt(fitCrc(headerBytes), 2);
  file.append(body);
  file.pushInt(fitCrc(file.toUint8Array()), 2);
  return file.toUint8Array();
}
