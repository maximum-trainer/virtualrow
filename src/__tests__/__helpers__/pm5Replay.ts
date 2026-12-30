// =============================================================================
// End-to-end PM5 replay harness (issue #1124, RV-05).
//
// Unit tests mock their own inputs, which is how RV-01 (ms vs s) passed CI for
// weeks. This harness drives a recorded PM5 session — raw characteristic
// notifications with wall-clock arrival timestamps — through the same stack
// the live BLE path uses:
//
//   fixture JSON
//     → pm5-base `_extract*` parsers
//     → `pm5MessageToData`
//     → `WorkoutService.updateSessionWithPM5Data`
//     → optional `WorkoutProgressController.update`
//     → `encodeSession` (FIT)
//
// and returns the final `WorkoutSession`, the terminal `WorkoutProgress` (when
// a workout was supplied) and the FIT bytes, so tests can compare against a
// golden file derived from the PM5's own end-of-row summary.
//
// The fixture format is JSON, in `src/__tests__/fixtures/pm5/`. See
// `fixtures/pm5/README.md` for the schema and the recording procedure.
// =============================================================================

import type { PM5Data, StructuredWorkout, WorkoutProgress, WorkoutSession } from '../../lib/types/index';
import type { PM5MessageData } from '../../lib/vendor/pm5-base.js';
import PM5 from '../../lib/vendor/pm5-base.js';
import { pm5MessageToData } from '../../lib/adapters/pm5MessageMap';
import { WorkoutService } from '../../lib/adapters/workoutService';
import { WorkoutProgressController } from '../../lib/utils/workoutProgress';
import { encodeSession } from '../../lib/adapters/fitEncoderService';
import { ReadingNormaliser } from '../../lib/domain/rowReading';
import { ForceCurveAssembler, decodeForceCurvePacket } from '../../lib/adapters/forceCurveAssembler';

/** PM5 rowing-service characteristic UUIDs we accept in a recording. */
export const PM5_CHARACTERISTICS = {
  generalStatus: 'ce060031-43e5-11e4-916c-0800200c9a66',
  additionalStatus: 'ce060032-43e5-11e4-916c-0800200c9a66',
  additionalStatus2: 'ce060033-43e5-11e4-916c-0800200c9a66',
  strokeData: 'ce060035-43e5-11e4-916c-0800200c9a66',
  additionalStrokeData: 'ce060036-43e5-11e4-916c-0800200c9a66',
  endOfWorkoutSummary: 'ce060039-43e5-11e4-916c-0800200c9a66',
  /** #1137: per-stroke force curve, force against time. */
  forceCurve: 'ce06003d-43e5-11e4-916c-0800200c9a66',
  /** #1109: force against handle travel (2026 firmware). */
  forceCurveDistance: 'ce060043-43e5-11e4-916c-0800200c9a66',
  /** #1714: the PM5's split/interval records and the rest of its summary. */
  splitData: 'ce060037-43e5-11e4-916c-0800200c9a66',
  additionalSplitData: 'ce060038-43e5-11e4-916c-0800200c9a66',
  additionalWorkoutSummary: 'ce06003a-43e5-11e4-916c-0800200c9a66',
  additionalWorkoutSummary2: 'ce06003c-43e5-11e4-916c-0800200c9a66',
} as const;

const FORCE_CURVE_UUIDS: readonly string[] = [
  PM5_CHARACTERISTICS.forceCurve,
  PM5_CHARACTERISTICS.forceCurveDistance,
];

const SHORT_CODE_TO_UUID: Readonly<Record<string, string>> = {
  '0x0031': PM5_CHARACTERISTICS.generalStatus,
  '0x0032': PM5_CHARACTERISTICS.additionalStatus,
  '0x0033': PM5_CHARACTERISTICS.additionalStatus2,
  '0x0035': PM5_CHARACTERISTICS.strokeData,
  '0x0036': PM5_CHARACTERISTICS.additionalStrokeData,
  '0x0039': PM5_CHARACTERISTICS.endOfWorkoutSummary,
  '0x003d': PM5_CHARACTERISTICS.forceCurve,
  '0x0043': PM5_CHARACTERISTICS.forceCurveDistance,
  '0x0037': PM5_CHARACTERISTICS.splitData,
  '0x0038': PM5_CHARACTERISTICS.additionalSplitData,
  '0x003a': PM5_CHARACTERISTICS.additionalWorkoutSummary,
  '0x003c': PM5_CHARACTERISTICS.additionalWorkoutSummary2,
};

/** The pm5-base event type each characteristic's listener reports. */
const MESSAGE_TYPE_BY_UUID: Readonly<Record<string, string>> = {
  [PM5_CHARACTERISTICS.generalStatus]: 'general-status',
  [PM5_CHARACTERISTICS.additionalStatus]: 'additional-status',
  [PM5_CHARACTERISTICS.additionalStatus2]: 'additional-status2',
  [PM5_CHARACTERISTICS.strokeData]: 'stroke-data',
  [PM5_CHARACTERISTICS.additionalStrokeData]: 'additional-stroke-data',
  [PM5_CHARACTERISTICS.endOfWorkoutSummary]: 'end-of-workout-summary',
  [PM5_CHARACTERISTICS.splitData]: 'split-data',
  [PM5_CHARACTERISTICS.additionalSplitData]: 'additional-split-data',
  [PM5_CHARACTERISTICS.additionalWorkoutSummary]: 'additional-workout-summary',
  [PM5_CHARACTERISTICS.additionalWorkoutSummary2]: 'additional-workout-summary2',
};

/** One raw PM5 BLE notification, as recorded over a real session. */
export interface PM5RecordingFrame {
  /** Seconds from the start of the recording to when this notification arrived. */
  t: number;
  /** Characteristic the frame came in on: the full UUID or a `0x00XX` short code. */
  char: string;
  /** Payload bytes, hex-encoded, no `0x` prefix, no separators. Case-insensitive. */
  hex: string;
}

/** The PM5's own end-of-row summary — the ground truth the test compares against. */
export interface PM5RecordingSummary {
  /** Total erg metres the PM5 reported (metres). */
  totalDistance: number;
  /** Total erg time the PM5 reported (seconds). */
  totalErgTime: number;
  /** Average pace across the whole piece (seconds per 500 m). */
  averagePace500: number;
  /** Per-interval totals as the PM5 showed them on the end-of-row screen. */
  intervals: Array<{ distance: number; time: number; pace: number }>;
}

/** A recorded PM5 session plus the monitor's own end-of-row numbers. */
export interface PM5Recording {
  /** Short, human-readable label, e.g. "2x500m-60s-rest". */
  label: string;
  /** Free-text provenance — monitor, firmware, rower, date. Not read by tests. */
  description?: string;
  /** ISO-8601 time the recording was captured. Not read by tests. */
  recordedAt?: string;
  /**
   * `true` if this file was hand-crafted rather than captured off a real PM5.
   * The replay test is only meaningful against a real recording (FR1); a
   * synthetic one is enough to shake the harness out while the real one is
   * being made, and the test suite flags it with a `console.info`.
   */
  synthetic?: boolean;
  summary: PM5RecordingSummary;
  frames: PM5RecordingFrame[];
}

/** The result of replaying a recording through the full pipeline. */
export interface ReplayResult {
  /** The `WorkoutSession` as `WorkoutService.endSession()` returned it. */
  session: WorkoutSession;
  /** Terminal `WorkoutProgress` if a workout was provided; `null` otherwise. */
  progress: WorkoutProgress | null;
  /** FIT bytes produced by `encodeSession(session)`. */
  fit: Uint8Array;
}

export interface ReplayOptions {
  /** Attach a structured workout to the session; drives `WorkoutProgressController`. */
  workout?: StructuredWorkout;
  /** Route id to pass to `startSession`. Defaults to the recording's label. */
  routeId?: string;
  /** Route name to pass to `startSession`. Defaults to the recording's label. */
  routeName?: string;
  /**
   * Wall-clock the session uses for `startTime`. Defaults to a fixed epoch
   * so the encoded FIT is byte-stable across machines.
   */
  startTime?: Date;
}

const DEFAULT_START = new Date('2026-12-09T08:00:00Z');

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/i, '').replace(/[\s_]/g, '').toLowerCase();
  if (clean.length % 2 !== 0) {
    throw new Error(`pm5-replay: hex payload has odd length (${clean.length}): "${hex}"`);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    const byte = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) {
      throw new Error(`pm5-replay: non-hex characters in payload: "${hex}"`);
    }
    out[i] = byte;
  }
  return out;
}

function resolveCharacteristicUuid(char: string): string {
  const lower = char.toLowerCase();
  if (SHORT_CODE_TO_UUID[lower]) return SHORT_CODE_TO_UUID[lower];
  const known = Object.values(PM5_CHARACTERISTICS) as readonly string[];
  if (known.includes(lower)) return lower;
  throw new Error(`pm5-replay: unknown characteristic "${char}"`);
}

/**
 * Parse a recorded characteristic notification with the real `pm5-base.js`
 * extractor for that characteristic, returning the field bag that the live
 * BLE callback would have seen.
 */
export function parseFrame(frame: PM5RecordingFrame, parser: PM5 = makeParser()): PM5MessageData {
  const uuid = resolveCharacteristicUuid(frame.char);
  const bytes = hexToBytes(frame.hex);
  const event = { target: { value: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) } };

  switch (uuid) {
    case PM5_CHARACTERISTICS.generalStatus:
      // General-status produces { elapsedTime, distance, strokeState }; the
      // app ignores strokeState, but `elapsedTime` and `distance` flow on.
      return (parser as unknown as {
        _extractGeneralStatus(e: typeof event, m?: boolean): PM5MessageData;
      })._extractGeneralStatus(event, false);
    case PM5_CHARACTERISTICS.additionalStatus:
      return (parser as unknown as {
        _extractAdditionalStatus(e: typeof event, m?: boolean): PM5MessageData;
      })._extractAdditionalStatus(event, false);
    case PM5_CHARACTERISTICS.additionalStatus2:
      return parser._extractAdditionalStatus2(event, false);
    case PM5_CHARACTERISTICS.strokeData:
      return parser._extractStrokeData(event, false);
    case PM5_CHARACTERISTICS.additionalStrokeData:
      return (parser as unknown as {
        _extractAdditionalStrokeData(e: typeof event, m?: boolean): PM5MessageData;
      })._extractAdditionalStrokeData(event, false);
    case PM5_CHARACTERISTICS.endOfWorkoutSummary:
      return parser._extractEndOfWorkoutSummary(event, false);
    case PM5_CHARACTERISTICS.splitData:
      return parser._extractSplitData(event);
    case PM5_CHARACTERISTICS.additionalSplitData:
      return parser._extractAdditionalSplitData(event);
    case PM5_CHARACTERISTICS.additionalWorkoutSummary:
      return parser._extractAdditionalWorkoutSummary(event);
    case PM5_CHARACTERISTICS.additionalWorkoutSummary2:
      return parser._extractAdditionalWorkoutSummary2(event);
    default:
      throw new Error(`pm5-replay: no parser wired for "${uuid}"`);
  }
}

function makeParser(): PM5 {
  // The wrapper is constructed only for its `_extract*` methods; the
  // connect/disconnect/message callbacks are never fired.
  return new PM5(
    () => {},
    () => {},
    () => {},
    () => {},
  );
}

/**
 * Replay a recorded PM5 session through the real pipeline. Frames are fed in
 * their recorded order; the harness re-sets `WorkoutService`'s wall-clock
 * reads so the resulting `duration` and sample timestamps are a function of
 * `startTime` and each frame's `t`, not of the test machine's clock.
 */
export function replaySession(recording: PM5Recording, opts: ReplayOptions = {}): ReplayResult {
  const start = opts.startTime ?? DEFAULT_START;
  const routeId = opts.routeId ?? recording.label;
  const routeName = opts.routeName ?? recording.label;

  const workoutService = new WorkoutService();
  const controller = opts.workout ? new WorkoutProgressController(opts.workout) : null;
  // A separate normaliser for the controller feed. `WorkoutService` has its
  // own; both see the same raw frames, so their session-relative readings
  // agree without reaching into the service's private state.
  const controllerNormaliser = controller ? new ReadingNormaliser() : null;
  const parser = makeParser();

  // Sort by recorded arrival time; a well-formed fixture is already in order,
  // but a hand-made one may list characteristics grouped rather than mixed.
  const frames = [...recording.frames].sort((a, b) => a.t - b.t);

  workoutService.startSession(routeId, routeName, opts.workout?.id, 'pm5');

  let lastProgress: WorkoutProgress | null = null;
  let lastPm5Data: PM5Data | null = null;

  for (const frame of frames) {
    // Force-curve packets are reassembled per stroke (see
    // forceCurvesFromRecording); they carry no distance or time.
    if (FORCE_CURVE_UUIDS.includes(resolveCharacteristicUuid(frame.char))) continue;
    const fields = parseFrame(frame, parser);
    const partial = pm5MessageToData(fields, MESSAGE_TYPE_BY_UUID[resolveCharacteristicUuid(frame.char)]);
    if (partial.distance == null || partial.elapsedTime == null) {
      // Not every frame carries distance+elapsedTime together (e.g. an
      // end-of-workout summary carries them; a stroke-data without them
      // only updates per-stroke mechanics and the drag factor). Merge
      // onto the running PM5Data snapshot so the update has both.
      const merged: PM5Data = {
        ...(lastPm5Data ?? { distance: 0, elapsedTime: 0 }),
        ...partial,
      };
      lastPm5Data = merged;
      workoutService.updateSessionWithPM5Data(merged);
    } else {
      lastPm5Data = { ...(lastPm5Data ?? {}), ...partial } as PM5Data;
      workoutService.updateSessionWithPM5Data(lastPm5Data);
    }
    if (controller && controllerNormaliser && lastPm5Data) {
      const reading = controllerNormaliser.next(lastPm5Data);
      lastProgress = controller.update(reading);
    }
  }

  const ended = workoutService.endSession();
  if (!ended) throw new Error('pm5-replay: endSession returned null');

  // Avoid mocking `globalThis.Date`: another test file running `vi.useFakeTimers`
  // in the same vitest worker would collide (CI shuffles file order). Instead
  // overwrite the time-derived fields from the fixture's recorded frame times
  // so the harness's output is a pure function of its inputs, and recompute
  // averagePace with the same rule `WorkoutService.endSession` uses.
  // The last reading's elapsed time is the PM5's erg time at the end of the
  // row, which `WorkoutService` wrote to `session.duration` directly (not via
  // wall-clock). Pin start/end from that so the FIT file's timestamps are a
  // function of the fixture, and let duration pass through — the RV-03 rule
  // (#1122) is already in `endSession`.
  const durationSec = Math.max(1, ended.duration);
  ended.startTime = start;
  ended.endTime = new Date(start.getTime() + durationSec * 1000);
  // Mirror the RV-03 formula so averagePace is deterministic even when
  // `endSession` did not recompute it (e.g. a row that ended before any
  // reading landed).
  if (ended.distance > 0 && durationSec > 0) {
    ended.averagePace =
      Math.round((durationSec / (ended.distance / 500)) * 10) / 10;
  }

  const fit = encodeSession(ended);
  return { session: ended, progress: lastProgress, fit };
}

/** One parsed frame and the running PM5Data snapshot after it (#1607 AC2). */
export interface ReplayedFrame {
  readonly frame: PM5RecordingFrame;
  /** The frame's own fields, as `pm5MessageToData` maps them. */
  readonly partial: Partial<PM5Data>;
  /** The merged snapshot the live BLE service would hand on. */
  readonly data: PM5Data;
}

/**
 * The merged PM5Data snapshot after every non-curve frame, in recorded order —
 * the stream `replaySession` feeds `WorkoutService`, for tests that consume
 * the readings themselves (#1607 AC2).
 */
export function replayFrames(recording: PM5Recording): ReplayedFrame[] {
  const parser = makeParser();
  const frames = [...recording.frames].sort((a, b) => a.t - b.t);
  const out: ReplayedFrame[] = [];
  let last: PM5Data | null = null;
  for (const frame of frames) {
    const uuid = resolveCharacteristicUuid(frame.char);
    if (FORCE_CURVE_UUIDS.includes(uuid)) continue;
    const partial = pm5MessageToData(parseFrame(frame, parser), MESSAGE_TYPE_BY_UUID[uuid]);
    const data: PM5Data = { ...(last ?? { distance: 0, elapsedTime: 0 }), ...partial };
    last = data;
    out.push({ frame, partial, data });
  }
  return out;
}

/** One stroke's force curve from a recording, next to the PM5's own stroke figures. */
export interface RecordedForceCurve {
  /** When the curve's last packet arrived, seconds from the recording start. */
  readonly t: number;
  /** Points the PM5 declared across the curve's packets (the header word counts). */
  readonly declaredPoints: number;
  /** The reassembled curve, Newtons. */
  readonly curve: readonly number[];
  /** peakDriveForce (N) from the 0x0035 stroke-data frame nearest in time, if any. */
  readonly peakDriveForce: number | null;
}

/**
 * #1137: reassemble every 0x003D curve in a recording with the app's own
 * decoder and assembler, and pair each with the nearest 0x0035 stroke-data
 * frame so a test can compare the curve's peak with the PM5's peak force.
 */
export function forceCurvesFromRecording(recording: PM5Recording): RecordedForceCurve[] {
  const parser = makeParser();
  const frames = [...recording.frames].sort((a, b) => a.t - b.t);
  const strokes: { t: number; peak: number }[] = [];
  for (const frame of frames) {
    if (resolveCharacteristicUuid(frame.char) !== PM5_CHARACTERISTICS.strokeData) continue;
    const peak = parseFrame(frame, parser).peakDriveForce;
    if (typeof peak === 'number' && peak > 0) strokes.push({ t: frame.t, peak });
  }

  const assembler = new ForceCurveAssembler();
  const out: RecordedForceCurve[] = [];
  let declared = 0;
  for (const frame of frames) {
    if (resolveCharacteristicUuid(frame.char) !== PM5_CHARACTERISTICS.forceCurve) continue;
    const packet = decodeForceCurvePacket(hexToBytes(frame.hex));
    if (!packet) continue;
    const headerWords = (hexToBytes(frame.hex)[0] ?? 0) & 0x0f;
    declared = packet.sequence === 0 ? headerWords : declared + headerWords;
    const curve = assembler.ingest(packet);
    if (!curve) continue;
    let nearest: { t: number; peak: number } | null = null;
    for (const s of strokes) {
      if (!nearest || Math.abs(s.t - frame.t) < Math.abs(nearest.t - frame.t)) nearest = s;
    }
    out.push({ t: frame.t, declaredPoints: declared, curve, peakDriveForce: nearest?.peak ?? null });
  }
  return out;
}
