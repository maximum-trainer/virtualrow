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
 *   fileId → event(timer start) → record… → event(timer stop) → lap… → session → activity
 *
 * The `route` the acceptance criteria name is not a parameter: R1 already
 * projects each sample onto the route polyline, so a sample carries its own
 * position and the encoder needs nothing beyond the session.
 */
import type { ActivitySample, Split, WorkoutSession } from '../types/index';
import { sessionIdToSerialNumber } from '../utils/exporters';
import {
  CURVE_SCALE,
  RITA_APPLICATION_ID,
  RITA_FIELD,
  RITA_PROTOCOL_VERSION,
  placeForceCurves,
  storedCurveValue,
  type RecordCurve,
} from './fitForceCurves';

/** Seconds between the Unix epoch and the FIT epoch, 1989-12-31T00:00:00Z. */
export const FIT_EPOCH_OFFSET_SECONDS = 631065600;

const SEMICIRCLES_PER_DEGREE = 2 ** 31 / 180;

/** Global message numbers, from the FIT profile. */
const MESG = {
  fileId: 0,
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

/**
 * Developer-field numbers on the record message. Stable within a FIT file
 * (bound by field_description); readers key off the field_name string, so the
 * actual integer doesn't matter as long as it's unique per developer_data_id.
 * Centralised so `buildFieldDescriptions` and `buildRecords` can't drift.
 */
const RECORD_DEV_FIELD = {
  driveLength: 0,       // mm (uint16)
  driveTime: 1,         // ms (uint16)
  strokeRecoveryTime: 2,// ms (uint16)
  peakDriveForce: 3,    // N  (uint16)
  averageDriveForce: 4, // N  (uint16)
  workPerStroke: 5,     // J  (uint16)
  // 6 is the session's drag_factor (SESSION_DEV_FIELD).
  // #1109 D2 — curve shape, on records that carry a RITA curve only.
  rectangleIndex: 7,    // % (uint8)
  peakPosition: 8,      // % of the drive (uint8)
  catchGradient: 9,     // % of the drive (uint8)
  finishPlateau: 10,    // % of the drive (uint8)
} as const;

/** #1109 D2 — the four shape measures beside each RITA curve, as whole per cent. */
const SHAPE_DEV_FIELDS: DevFieldSpec[] = [
  { num: RECORD_DEV_FIELD.rectangleIndex, devDataIndex: 0, type: BASE.uint8, scale: 100 },
  { num: RECORD_DEV_FIELD.peakPosition, devDataIndex: 0, type: BASE.uint8, scale: 100 },
  { num: RECORD_DEV_FIELD.catchGradient, devDataIndex: 0, type: BASE.uint8, scale: 100 },
  { num: RECORD_DEV_FIELD.finishPlateau, devDataIndex: 0, type: BASE.uint8, scale: 100 },
];

function shapeRow(placed: RecordCurve): DevRow {
  const s = placed.shape;
  return [s?.rectangleIndex, s?.peakPosition, s?.catchGradient, s?.finishPlateau];
}

const RECORD_DEV_FIELDS: DevFieldSpec[] = [
  { num: RECORD_DEV_FIELD.driveLength, devDataIndex: 0, type: BASE.uint16, scale: 1000 },
  { num: RECORD_DEV_FIELD.driveTime, devDataIndex: 0, type: BASE.uint16, scale: 1000 },
  { num: RECORD_DEV_FIELD.strokeRecoveryTime, devDataIndex: 0, type: BASE.uint16, scale: 1000 },
  { num: RECORD_DEV_FIELD.peakDriveForce, devDataIndex: 0, type: BASE.uint16 },
  { num: RECORD_DEV_FIELD.averageDriveForce, devDataIndex: 0, type: BASE.uint16 },
  { num: RECORD_DEV_FIELD.workPerStroke, devDataIndex: 0, type: BASE.uint16 },
];

/**
 * Keep only developer fields some row actually carries, so a session rowed on
 * an FTMS rower (which never delivers drive-mechanics) does not describe six
 * empty dev columns on every record. Mirrors `withoutEmptyFields` for normal
 * fields.
 */
function withoutEmptyDevFields(fields: DevFieldSpec[], rows: Row[]): { fields: DevFieldSpec[]; rows: Row[] } {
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

interface BuiltRecords {
  set: MessageSet;
  devRows: Row[];
  /** Curves by record index; empty when the session carries none. */
  curves: Map<number, RecordCurve>;
  /** Points per curve in this file (every curve shares the array size). */
  pointCount: number;
}

/**
 * Write the records. Without curves this is one message set. With curves,
 * records carrying one use a second local message type whose definition adds
 * the RITA curve fields, so the other records do not carry an empty array.
 */
function writeRecords(writer: ByteWriter, built: BuiltRecords): void {
  if (built.curves.size === 0) {
    writeMessageSet(writer, built.set, built.devRows);
    return;
  }
  const curveSet = {
    fields: built.set.fields,
    devFields: [...(built.set.devFields ?? []), ...SHAPE_DEV_FIELDS, ...ritaCurveFields(built.pointCount)],
  };
  writeDefinition(writer, 0, built.set);
  writeDefinition(writer, 1, { globalNum: MESG.record, ...curveSet });
  built.set.rows.forEach((row, i) => {
    const placed = built.curves.get(i);
    const own: DevRow = built.set.devFields ? (built.devRows[i] ?? []) : [];
    if (placed) {
      writeData(writer, 1, curveSet, row, [...own, ...shapeRow(placed), ...ritaCurveRow(placed)]);
    } else {
      writeData(writer, 0, built.set, row, own);
    }
  });
}

function buildRecords(
  samples: ActivitySample[],
  startTime: Date,
  forceCurves: WorkoutSession['forceCurves'] = [],
): BuiltRecords {
  const fields: FieldSpec[] = [
    { num: 253, type: BASE.uint32 },             // timestamp
    { num: 0, type: BASE.sint32 },               // positionLat
    { num: 1, type: BASE.sint32 },               // positionLong
    { num: 5, type: BASE.uint32, scale: 100 },   // distance
    { num: 3, type: BASE.uint8 },                // heartRate
    { num: 4, type: BASE.uint8 },                // cadence
    { num: 7, type: BASE.uint16 },               // power
    { num: 6, type: BASE.uint16, scale: 1000 },  // speed
  ];
  const rows: Row[] = samples.map((sample) => [
    toFitTimestamp(new Date(startTime.getTime() + sample.t * 1000)),
    toSemicircles(sample.lat),
    toSemicircles(sample.lng),
    sample.distance,
    sample.heartRate,
    sample.cadence,
    sample.power,
    speedFromPace(sample.pace),
  ]);
  const devRowsFull: Row[] = samples.map((sample) => [
    sample.driveLength,
    sample.driveTime,
    sample.strokeRecoveryTime,
    sample.peakDriveForce,
    sample.averageDriveForce,
    sample.workPerStroke,
  ]);
  const { fields: devFields, rows: devRows } = withoutEmptyDevFields(RECORD_DEV_FIELDS, devRowsFull);
  const { fields: keptFields, rows: keptRows } = withoutEmptyFields(fields, rows);
  const set: MessageSet = {
    globalNum: MESG.record,
    fields: keptFields,
    rows: keptRows,
    devFields: devFields.length > 0 ? devFields : undefined,
  };
  const placed = placeForceCurves(samples, forceCurves);
  return {
    set,
    devRows,
    curves: new Map(placed.map((p) => [p.recordIndex, p])),
    pointCount: placed[0]?.curve.length ?? 0,
  };
}

/**
 * The two header messages intervals.icu and every other FIT reader need
 * before a developer field appears in a record definition: one
 * developer_data_id per index, then one field_description per dev field.
 *
 * `application_id` is an opaque 16-byte handle the reader uses to
 * distinguish our dev fields from another app's with the same field number.
 * The value is arbitrary; it just has to be stable across every file we
 * emit so a reader that caches field metadata does not re-learn it.
 */
const APPLICATION_ID = [
  // "VROWVIRTUALROWR1" — static ASCII, 16 bytes.
  0x56, 0x52, 0x4f, 0x57, 0x56, 0x49, 0x52, 0x54, 0x55, 0x41, 0x4c, 0x52, 0x4f, 0x57, 0x52, 0x31,
] as const;

/** Developer data index of the RITA rowing standard's fields; ours are index 0. */
const RITA_DEV_INDEX = 1;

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
 * field_description messages for the RITA curve fields, on developer data
 * index 1. Unlike ours these declare a scale (profile field 6), which the
 * standard requires for the curve (N × 10).
 */
const RITA_DESCRIPTIONS: Array<{ fieldNum: number; baseType: BaseType; name: string; units: string; scale?: number }> = [
  { fieldNum: RITA_FIELD.handleForceCurve, baseType: BASE.uint16, name: 'HandleForceCurve', units: 'N', scale: CURVE_SCALE },
  { fieldNum: RITA_FIELD.abscissaType, baseType: BASE.uint8, name: 'InstrokeAbscissaType', units: '' },
  { fieldNum: RITA_FIELD.sampleInterval, baseType: BASE.uint16, name: 'InstrokeSampleInterval', units: '' },
  { fieldNum: RITA_FIELD.pointCount, baseType: BASE.uint8, name: 'InstrokePointCount', units: '' },
];

function writeRitaFieldDescriptions(writer: ByteWriter): void {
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
  for (const description of RITA_DESCRIPTIONS) {
    writer.push(0x00);
    writer.push(RITA_DEV_INDEX);
    writer.push(description.fieldNum);
    writer.push(description.baseType.id);
    writer.push(...encodeFitString(description.name, NAME_LEN));
    writer.push(description.scale ?? BASE.uint8.invalid);
    writer.push(...encodeFitString(description.units, UNITS_LEN));
  }
}

/**
 * One field_description per record-level developer field. Field names drive
 * how intervals.icu labels columns on the raw-data page — keep them short
 * and specific. Units are shown next to values where the UI supports them.
 */
interface DevFieldDescription {
  fieldNum: number;
  baseType: BaseType;
  name: string;
  units: string;
}

const RECORD_DEV_DESCRIPTIONS: DevFieldDescription[] = [
  { fieldNum: RECORD_DEV_FIELD.driveLength, baseType: BASE.uint16, name: 'drive_length', units: 'm' },
  { fieldNum: RECORD_DEV_FIELD.driveTime, baseType: BASE.uint16, name: 'drive_time', units: 's' },
  { fieldNum: RECORD_DEV_FIELD.strokeRecoveryTime, baseType: BASE.uint16, name: 'stroke_recovery_time', units: 's' },
  { fieldNum: RECORD_DEV_FIELD.peakDriveForce, baseType: BASE.uint16, name: 'peak_drive_force', units: 'N' },
  { fieldNum: RECORD_DEV_FIELD.averageDriveForce, baseType: BASE.uint16, name: 'average_drive_force', units: 'N' },
  { fieldNum: RECORD_DEV_FIELD.workPerStroke, baseType: BASE.uint16, name: 'work_per_stroke', units: 'J' },
  { fieldNum: RECORD_DEV_FIELD.rectangleIndex, baseType: BASE.uint8, name: 'rectangle_index', units: '%' },
  { fieldNum: RECORD_DEV_FIELD.peakPosition, baseType: BASE.uint8, name: 'peak_position', units: '%' },
  { fieldNum: RECORD_DEV_FIELD.catchGradient, baseType: BASE.uint8, name: 'catch_gradient', units: '%' },
  { fieldNum: RECORD_DEV_FIELD.finishPlateau, baseType: BASE.uint8, name: 'finish_plateau', units: '%' },
];

/**
 * Developer fields on the session message (#999 FR3 follow-up). Drag factor
 * is one dimensionless uint8 per row, delivered by the PM5 end-of-workout
 * summary. It shares `developer_data_index` 0 with the record-level dev
 * fields, so its number must not collide with any in `RECORD_DEV_FIELD`.
 */
const SESSION_DEV_FIELD = {
  dragFactor: 6,
} as const;

const SESSION_DEV_FIELDS: DevFieldSpec[] = [
  { num: SESSION_DEV_FIELD.dragFactor, devDataIndex: 0, type: BASE.uint8 },
];

const SESSION_DEV_DESCRIPTIONS: DevFieldDescription[] = [
  { fieldNum: SESSION_DEV_FIELD.dragFactor, baseType: BASE.uint8, name: 'drag_factor', units: '' },
];

/** Encode a text string as a null-terminated fixed-length byte array. */
function encodeFitString(text: string, size: number): number[] {
  const bytes = new Array<number>(size).fill(0);
  for (let i = 0; i < Math.min(text.length, size - 1); i++) bytes[i] = text.charCodeAt(i) & 0xff;
  return bytes;
}

function writeFieldDescriptions(writer: ByteWriter, descriptions: DevFieldDescription[]): void {
  if (descriptions.length === 0) return;
  const NAME_LEN = 24;
  const UNITS_LEN = 16;
  // One definition, reused for every description row (same local type 0).
  writer.push(0x40, 0x00, 0x00);
  writer.pushInt(MESG.fieldDescription, 2);
  writer.push(5);
  writer.push(0, 1, 0x02);              // developer_data_index: uint8
  writer.push(1, 1, 0x02);              // field_definition_number: uint8
  writer.push(2, 1, 0x02);              // fit_base_type_id: uint8
  writer.push(3, NAME_LEN, 0x07);       // field_name: string
  writer.push(8, UNITS_LEN, 0x07);      // units: string
  for (const description of descriptions) {
    writer.push(0x00);
    writer.push(0);                      // developer_data_index 0
    writer.push(description.fieldNum);
    writer.push(description.baseType.id);
    writer.push(...encodeFitString(description.name, NAME_LEN));
    writer.push(...encodeFitString(description.units, UNITS_LEN));
  }
}

/** What one lap covers: a 500 m split, or the whole row when none was reached. */
interface Lap {
  endTime: Date;
  elapsedSeconds: number;
  distance: number;
  pace?: number | undefined;
  power?: number | undefined;
  heartRate?: number | undefined;
  /** Strokes taken on this lap (issue #999 FR3 / D4(b) — FIT native field). */
  totalStrokes?: number | undefined;
  /** #1125 FR4 — `active` or `rest` on a structured-workout lap; absent on 500 m splits. */
  intensity?: 'active' | 'rest' | undefined;
}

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

/**
 * Laps on a row (#1125 FR1–FR4):
 *
 * - Split times are already interpolated (workoutService), so two laps never
 *   share a timestamp when a reading jumps multiple splits.
 * - The tail past the last boundary is kept as a final partial lap when
 *   it is ≥ 1 m (FR2).
 * - Lap pace comes from the lap's own distance/time; power and heart rate
 *   are time-weighted averages over the lap's samples (FR3). Split-level
 *   snapshots fall back in when the activity stream has no samples.
 * - A structured workout with recorded `intervalBoundaries` exports one
 *   lap per segment with `intensity` = active or rest (FR4). Otherwise
 *   laps are the 500 m splits as today.
 */
function buildLaps(session: WorkoutSession): Lap[] {
  const useIntervals =
    !!session.structuredWorkoutId &&
    !!session.intervalBoundaries &&
    session.intervalBoundaries.length > 0;
  // #1410 (RR-13) FR5 — a race is a lap of its own: the paddle up before it,
  // the race itself, and the row after it.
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
    return [{
      endTime: session.endTime ?? new Date(session.startTime.getTime() + session.duration * 1000),
      elapsedSeconds: session.duration,
      distance: session.distance,
      pace: session.averagePace || undefined,
      heartRate: session.heartRateAvg,
      totalStrokes: strokesBetween(session.samples, -1, session.duration),
    }];
  }

  const laps: Lap[] = [];
  let previousTime = 0;
  let previousDistance = 0;
  for (const b of boundaries) {
    const lap = makeLap(session, previousTime, b.time, b.distance - previousDistance);
    lap.intensity = b.intensity;
    if (b.snap) {
      if (lap.heartRate === undefined) lap.heartRate = b.snap.heartRate;
      if (lap.power === undefined) lap.power = b.snap.power;
    }
    laps.push(lap);
    previousTime = b.time;
    previousDistance = b.distance;
  }
  const tailDistance = session.distance - previousDistance;
  const tailSeconds = session.duration - previousTime;
  if (tailDistance >= 1 && tailSeconds > 0) {
    laps.push(makeLap(session, previousTime, session.duration, tailDistance));
  }
  return laps;
}

function makeLap(
  session: WorkoutSession,
  fromT: number,
  toT: number,
  distance: number,
): Lap {
  const elapsedSeconds = toT - fromT;
  // Lap pace is the lap's own average: distance rowed divided by time taken,
  // scaled to seconds per 500 m. Matches the `averagePace` formula for the
  // session (workoutService #1122 FR2) and is what the PM5 reports per
  // split. Power and HR are time-weighted means of their 1 Hz samples
  // (#1125 FR3), which an instantaneous-snapshot approach can miss by a
  // whole lap-length.
  const pace =
    distance > 0 && elapsedSeconds > 0
      ? Math.round(((elapsedSeconds * 500) / distance) * 10) / 10
      : undefined;
  const avgPower = timeWeightedMean(session.samples, fromT, toT, (s) => s.power);
  const avgHr = timeWeightedMean(session.samples, fromT, toT, (s) => s.heartRate);
  return {
    endTime: new Date(session.startTime.getTime() + toT * 1000),
    elapsedSeconds,
    distance,
    pace,
    power: avgPower !== undefined ? Math.round(avgPower) : undefined,
    heartRate: avgHr !== undefined ? Math.round(avgHr) : undefined,
    totalStrokes: strokesBetween(session.samples, fromT, toT),
  };
}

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
  ];

  // FIT intensity enum (lap_mesg, field 23): active=0, rest=1, warmup=2, cooldown=3.
  const INTENSITY_ACTIVE = 0;
  const INTENSITY_REST = 1;

  let lapStart = startTime;
  const rows: Row[] = laps.map((lap, index) => {
    const row: Row = [
      index,
      toFitTimestamp(lap.endTime),
      toFitTimestamp(lapStart),
      EVENT_LAP,
      EVENT_TYPE_STOP,
      lap.elapsedSeconds,
      lap.elapsedSeconds,
      lap.distance,
      speedFromPace(lap.pace),
      lap.heartRate,
      lap.power,
      lap.totalStrokes,
      SPORT_ROWING,
      SUB_SPORT_INDOOR_ROWING,
      lap.intensity === 'active'
        ? INTENSITY_ACTIVE
        : lap.intensity === 'rest'
          ? INTENSITY_REST
          : undefined,
    ];
    lapStart = lap.endTime;
    return row;
  });
  return { globalNum: MESG.lap, ...withoutEmptyFields(fields, rows) };
}

function buildSessionMessage(
  session: WorkoutSession,
  start: Date,
  end: Date,
  lapCount: number,
): { set: MessageSet; devRows: Row[] } {
  const totalStrokes = strokesBetween(session.samples, -1, session.duration);
  const hasDragFactor = session.dragFactor !== undefined;
  const set: MessageSet = {
    globalNum: MESG.session,
    fields: [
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
    ],
    rows: [[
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
    ]],
    devFields: hasDragFactor ? SESSION_DEV_FIELDS : undefined,
  };
  const devRows: Row[] = hasDragFactor ? [[session.dragFactor]] : [];
  return { set, devRows };
}

/**
 * Encode a completed session as a binary FIT Activity file.
 *
 * Pure: given the same session it returns the same bytes, and it touches
 * neither the DOM nor the network (AC2.7).
 */
export function encodeSession(session: WorkoutSession): Uint8Array {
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
  // descriptions can be declared before either is written. FIT readers reject
  // a data message that references a developer field they have not yet seen
  // a field_description for, so all descriptions — record-level and
  // session-level — go in one block right after the file's first timer event.
  const records = session.samples.length > 0 ? buildRecords(session.samples, start, session.forceCurves) : null;
  const sessionBuilt = buildSessionMessage(session, start, end, laps.length);
  const recordDevNums = new Set((records?.set.devFields ?? []).map((d) => d.num));
  if (records && records.curves.size > 0) for (const d of SHAPE_DEV_FIELDS) recordDevNums.add(d.num);
  const sessionDevNums = new Set((sessionBuilt.set.devFields ?? []).map((d) => d.num));
  const descriptions = [
    ...RECORD_DEV_DESCRIPTIONS.filter((d) => recordDevNums.has(d.fieldNum)),
    ...SESSION_DEV_DESCRIPTIONS.filter((d) => sessionDevNums.has(d.fieldNum)),
  ];
  if (descriptions.length > 0) {
    writeDeveloperDataId(body);
    writeFieldDescriptions(body, descriptions);
  }
  if (records && records.curves.size > 0) {
    writeDeveloperDataId(body, RITA_APPLICATION_ID, RITA_DEV_INDEX, RITA_PROTOCOL_VERSION);
    writeRitaFieldDescriptions(body);
  }

  if (records) {
    writeRecords(body, records);
  }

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
