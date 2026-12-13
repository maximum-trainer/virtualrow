/**
 * Minimal CSAFE framing for the PM5 control service (#1147 FR2).
 *
 * The PM5 takes CSAFE frames on its control transmit characteristic
 * (CE060021) and answers on control receive (CE060022). Concept2's PM
 * CSAFE spec: a standard frame is
 *
 *   0xF1  contents…  checksum  0xF2
 *
 * where the checksum is the XOR of every content byte, and any of
 * 0xF0–0xF3 inside contents or checksum is byte-stuffed as 0xF3 followed by
 * (byte − 0xF0). PM-specific commands ride inside the CSAFE_SETUSERCFG1
 * wrapper (0x1A, length, commands…), as PyRow and Concept2's samples send
 * them. Only the drag-factor read is implemented: CSAFE_PM_GET_DRAGFACTOR
 * (0xC1), answered with one byte.
 *
 * Pure, framework-free, strict-ready.
 */

export const CSAFE_EXT_FRAME_START = 0xf0;
export const CSAFE_FRAME_START = 0xf1;
export const CSAFE_FRAME_STOP = 0xf2;
export const CSAFE_STUFF = 0xf3;
export const CSAFE_SETUSERCFG1 = 0x1a;
export const CSAFE_PM_GET_DRAGFACTOR = 0xc1;

const needsStuffing = (b: number): boolean => b >= 0xf0 && b <= 0xf3;

const stuff = (bytes: readonly number[]): number[] =>
  bytes.flatMap((b) => (needsStuffing(b) ? [CSAFE_STUFF, b - 0xf0] : [b]));

const xor = (bytes: readonly number[]): number => bytes.reduce((acc, b) => acc ^ b, 0);

/** Wrap contents in a standard CSAFE frame, with checksum and stuffing. */
export const buildCsafeFrame = (contents: readonly number[]): Uint8Array<ArrayBuffer> =>
  new Uint8Array([CSAFE_FRAME_START, ...stuff([...contents, xor(contents)]), CSAFE_FRAME_STOP]);

/** CSAFE_SETUSERCFG1 { CSAFE_PM_GET_DRAGFACTOR } — `F1 1A 01 C1 DA F2`. */
export const encodeGetDragFactor = (): Uint8Array<ArrayBuffer> =>
  buildCsafeFrame([CSAFE_SETUSERCFG1, 0x01, CSAFE_PM_GET_DRAGFACTOR]);

/**
 * Unframe a CSAFE response: strip start/stop, undo stuffing, check the
 * checksum. Returns the contents (status byte first), or `null` when the
 * bytes are not one valid frame.
 */
export const unframeCsafe = (raw: Uint8Array): number[] | null => {
  const start = raw.indexOf(CSAFE_FRAME_START);
  const stop = raw.lastIndexOf(CSAFE_FRAME_STOP);
  if (start < 0 || stop <= start) return null;
  const body: number[] = [];
  for (let i = start + 1; i < stop; i++) {
    const b = raw[i] ?? 0;
    if (b === CSAFE_STUFF) {
      const next = raw[i + 1];
      if (next === undefined || next > 0x03) return null;
      body.push(0xf0 + next);
      i += 1;
    } else {
      body.push(b);
    }
  }
  if (body.length < 2) return null;
  const checksum = body.pop() as number;
  if (xor(body) !== checksum) return null;
  return body;
};

/**
 * Walk `id, length, data…` command responses and return the data of the
 * first one whose id is `want`, looking inside a CSAFE_SETUSERCFG1 wrapper.
 */
export const findCsafeResponse = (items: readonly number[], want: number): number[] | null => {
  let i = 0;
  while (i + 1 < items.length) {
    const id = items[i] ?? 0;
    const len = items[i + 1] ?? 0;
    const data = items.slice(i + 2, i + 2 + len);
    if (data.length < len) return null;
    if (id === want) return data;
    if (id === CSAFE_SETUSERCFG1) {
      const inner = findCsafeResponse(data, want);
      if (inner) return inner;
    }
    i += 2 + len;
  }
  return null;
};

/**
 * Read the drag factor from a CSAFE_PM_GET_DRAGFACTOR response. `null` when
 * the bytes are not that response. A PM5 that has not seen the flywheel
 * spin since power-on answers 0, which is returned as is.
 */
export const parseDragFactorResponse = (raw: Uint8Array): number | null => {
  const contents = unframeCsafe(raw);
  if (!contents) return null;
  // contents[0] is the CSAFE status byte; responses follow it.
  const data = findCsafeResponse(contents.slice(1), CSAFE_PM_GET_DRAGFACTOR);
  if (!data || data.length < 1) return null;
  return data[0] ?? null;
};

// ---------------------------------------------------------------------------
// #1109 FR1 / D1 — reading a stroke's force curve by command, for a PM5
// that sends no curve notifications. From the CSAFE definition's "Get Force
// Curve" example (rev 0.36) as pm5-force-logger replays it: ask the stroke
// state until the stroke is in its recovery, then read the force-plot data,
// up to 32 bytes (16 points) a request, until a read comes back short.
// ---------------------------------------------------------------------------

export const CSAFE_PM_GET_STROKESTATE = 0xbf;
export const CSAFE_PM_GET_FORCEPLOTDATA = 0x6b;
/** Bytes asked for per force-plot read: 16 points, the most the PM5 sends at once. */
export const FORCEPLOT_BLOCK_BYTES = 32;
/** CSAFE_PM_GET_STROKESTATE answers 4 while the stroke is in its recovery. */
export const STROKE_STATE_RECOVERY = 4;

/** CSAFE_SETUSERCFG1 { CSAFE_PM_GET_STROKESTATE }. */
export const encodeGetStrokeState = (): Uint8Array<ArrayBuffer> =>
  buildCsafeFrame([CSAFE_SETUSERCFG1, 0x01, CSAFE_PM_GET_STROKESTATE]);

/** CSAFE_SETUSERCFG1 { CSAFE_PM_GET_FORCEPLOTDATA, 1, bytes }. */
export const encodeGetForcePlotData = (bytes: number = FORCEPLOT_BLOCK_BYTES): Uint8Array<ArrayBuffer> =>
  buildCsafeFrame([CSAFE_SETUSERCFG1, 0x03, CSAFE_PM_GET_FORCEPLOTDATA, 0x01, bytes & 0xff]);

export type ForceCurveReply =
  | { readonly kind: 'state'; readonly state: number }
  /** `bytes` is how many bytes the PM5 says it returned; `points` are raw pounds-force. */
  | { readonly kind: 'plot'; readonly bytes: number; readonly points: readonly number[] };

/** What a reply to the force-curve commands says, or `null` for anything else. */
export const parseForceCurveReply = (raw: Uint8Array): ForceCurveReply | null => {
  const contents = unframeCsafe(raw);
  if (!contents) return null;
  const items = contents.slice(1);
  const state = findCsafeResponse(items, CSAFE_PM_GET_STROKESTATE);
  if (state && state.length >= 1) return { kind: 'state', state: state[0] ?? 0 };
  const plot = findCsafeResponse(items, CSAFE_PM_GET_FORCEPLOTDATA);
  if (!plot || plot.length < 1) return null;
  const said = plot[0] ?? 0;
  const n = Math.min(said, FORCEPLOT_BLOCK_BYTES, plot.length - 1) & ~1;
  const points: number[] = [];
  for (let k = 1; k < 1 + n; k += 2) points.push((plot[k] ?? 0) | ((plot[k + 1] ?? 0) << 8));
  return { kind: 'plot', bytes: said, points };
};

// ---------------------------------------------------------------------------
// #1315 FR2 — programming a workout.
//
// From the "Concept2 PM CSAFE Communication Definition" rev 0.31: the C2
// proprietary long set-configuration commands, the Response Format (Tables
// 8-9) and the Proprietary CSAFE Workout Configuration samples (pp. 80-95),
// which `pm5Csafe.workout.test.ts` replays byte for byte. Configuration
// commands ride in the 0x76 wrapper (SET PM configuration), as the samples
// send them. A long command is `[id, byteCount, ...data]`; values are MSB
// first. A frame is at most 120 bytes, flags, checksum and stuffing included.
// ---------------------------------------------------------------------------

/** C2 proprietary wrapper: SET PM configuration. */
export const CSAFE_SETPMCFG = 0x76;

export const CSAFE_MAX_FRAME_BYTES = 120;

/** C2 proprietary long set-configuration commands. */
export const CsafePm = {
  setWorkoutType: 0x01,
  setWorkoutDuration: 0x03,
  setRestDuration: 0x04,
  setSplitDuration: 0x05,
  setTargetPaceTime: 0x06,
  setScreenState: 0x13,
  configureWorkout: 0x14,
  setIntervalType: 0x17,
  setWorkoutIntervalCount: 0x18,
} as const;

/** Workout Type (Appendix A). */
export const WorkoutType = {
  justRowSplits: 0x01,
  fixedDistSplits: 0x03,
  fixedTimeSplits: 0x05,
  fixedTimeInterval: 0x06,
  fixedDistInterval: 0x07,
  variableInterval: 0x08,
} as const;

/** Interval Type (Appendix A). */
export const IntervalType = { time: 0x00, distance: 0x01 } as const;

/** Workout Duration identifier (Appendix A). Time is in 0.01 s, distance in metres. */
export const DurationType = { time: 0x00, calories: 0x40, distance: 0x80, wattMinutes: 0xc0 } as const;

/** Screen Type and Screen Value (Workout) (Appendix A). */
export const ScreenType = { workout: 0x01 } as const;
export const ScreenValueWorkout = { prepareToRowWorkout: 0x01, terminateWorkout: 0x02 } as const;

const checkByte = (n: number): number => {
  if (!Number.isInteger(n) || n < 0 || n > 0xff) throw new RangeError(`CSAFE: ${n} is not a byte`);
  return n;
};

const uint16 = (n: number): number[] => {
  if (!Number.isInteger(n) || n < 0 || n > 0xffff) throw new RangeError(`CSAFE: ${n} is not a uint16`);
  return [(n >> 8) & 0xff, n & 0xff];
};

const uint32 = (n: number): number[] => {
  if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) throw new RangeError(`CSAFE: ${n} is not a uint32`);
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
};

/** A long command: id (0x00-0x7F), data byte count, data. */
export function longCommand(id: number, data: readonly number[]): number[] {
  if (!Number.isInteger(id) || id < 0 || id > 0x7f) throw new RangeError('CSAFE: long command ids are 0x00-0x7F');
  return [id, checkByte(data.length), ...data.map(checkByte)];
}

/** Wrap C2 proprietary commands in 0x76 (SET PM configuration). */
export const pmConfig = (commands: readonly number[]): number[] => longCommand(CSAFE_SETPMCFG, commands);

export const setWorkoutType = (type: number): number[] => longCommand(CsafePm.setWorkoutType, [type]);

export const setWorkoutDuration = (type: number, value: number): number[] =>
  longCommand(CsafePm.setWorkoutDuration, [type, ...uint32(value)]);

export const setSplitDuration = (type: number, value: number): number[] =>
  longCommand(CsafePm.setSplitDuration, [type, ...uint32(value)]);

/** Rest in whole seconds. */
export const setRestDuration = (seconds: number): number[] =>
  longCommand(CsafePm.setRestDuration, uint16(seconds));

/** Target pace per 500 m in 0.01 s. */
export const setTargetPaceTime = (centiseconds: number): number[] =>
  longCommand(CsafePm.setTargetPaceTime, uint32(centiseconds));

export const setIntervalType = (type: number): number[] => longCommand(CsafePm.setIntervalType, [type]);

/** Zero-based interval number. */
export const setWorkoutIntervalCount = (index: number): number[] =>
  longCommand(CsafePm.setWorkoutIntervalCount, [index]);

/** Programming mode enable. */
export const configureWorkout = (): number[] => longCommand(CsafePm.configureWorkout, [0x01]);

export const setScreenState = (type: number, value: number): number[] =>
  longCommand(CsafePm.setScreenState, [type, value]);

export type CsafeFrameStatus = 'ok' | 'reject' | 'bad' | 'not-ready';

/**
 * The Previous Frame Status bits (0x30) of a response's status byte: how
 * the PM took the frame it is answering. A rejected workout configuration
 * is aborted whole. `null` when the bytes are not one valid frame, so a
 * garbled read never reads as "ok".
 */
export function parseFrameStatus(raw: Uint8Array): CsafeFrameStatus | null {
  const contents = unframeCsafe(raw);
  const status = contents?.[0];
  if (status === undefined) return null;
  switch (status & 0x30) {
    case 0x00:
      return 'ok';
    case 0x10:
      return 'reject';
    case 0x20:
      return 'bad';
    default:
      return 'not-ready';
  }
}
