/**
 * #1109 FR1 / D1 — read one stroke's force curve from the PM5 by command.
 *
 * The third source after the `0x0043` and `0x003D` notifications: for a PM5
 * that sends neither (the specification says a first-generation PM5 has no
 * `0x003D`), ask over CSAFE as the definition's "Get Force Curve" example
 * does. Poll the stroke state until the stroke is in its recovery, then read
 * force-plot blocks until one comes back short. Resolves the curve in
 * Newtons (force against time), or `null` on a timeout, a failed write or an
 * empty plot: the caller just has no curve for that stroke.
 */
import { LBF_TO_N } from './forceCurveAssembler';
import {
  FORCEPLOT_BLOCK_BYTES,
  STROKE_STATE_RECOVERY,
  encodeGetForcePlotData,
  encodeGetStrokeState,
  parseForceCurveReply,
  type ForceCurveReply,
} from './pm5Csafe';
import type { Pm5ControlIo } from './pm5DragFactorReader';

export interface ForceCurveCommandOptions {
  /** Wait for each reply at most this long, ms. */
  readonly replyTimeoutMs?: number;
  /** Ask the stroke state at most this many times before giving up. */
  readonly maxStatePolls?: number;
  /** Pause between stroke-state polls, ms. */
  readonly pollGapMs?: number;
  /** Read at most this many force-plot blocks (a curve is rarely over 6). */
  readonly maxBlocks?: number;
  readonly sleep?: (ms: number) => Promise<void>;
}

export const FORCE_CURVE_COMMAND_DEFAULTS = {
  replyTimeoutMs: 500,
  maxStatePolls: 20,
  pollGapMs: 50,
  maxBlocks: 16,
} as const;

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function readForceCurveByCommand(
  io: Pm5ControlIo,
  options: ForceCurveCommandOptions = {},
): Promise<number[] | null> {
  const replyTimeoutMs = options.replyTimeoutMs ?? FORCE_CURVE_COMMAND_DEFAULTS.replyTimeoutMs;
  const maxStatePolls = options.maxStatePolls ?? FORCE_CURVE_COMMAND_DEFAULTS.maxStatePolls;
  const pollGapMs = options.pollGapMs ?? FORCE_CURVE_COMMAND_DEFAULTS.pollGapMs;
  const maxBlocks = options.maxBlocks ?? FORCE_CURVE_COMMAND_DEFAULTS.maxBlocks;
  const sleep = options.sleep ?? realSleep;

  let waiting: ((reply: ForceCurveReply) => void) | null = null;
  let unsubscribe: (() => void) | null = null;
  const ask = async (frame: Uint8Array<ArrayBuffer>, kind: ForceCurveReply['kind']): Promise<ForceCurveReply | null> => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const reply = new Promise<ForceCurveReply | null>((resolve) => {
      timer = setTimeout(() => resolve(null), replyTimeoutMs);
      waiting = (r) => {
        if (r.kind === kind) resolve(r);
      };
    });
    try {
      await io.write(frame);
      return await reply;
    } finally {
      if (timer !== null) clearTimeout(timer);
      waiting = null;
    }
  };

  try {
    unsubscribe = await io.subscribe((bytes) => {
      const r = parseForceCurveReply(bytes);
      if (r) waiting?.(r);
    });
    let inRecovery = false;
    for (let i = 0; i < maxStatePolls && !inRecovery; i++) {
      const r = await ask(encodeGetStrokeState(), 'state');
      if (!r) return null;
      inRecovery = r.kind === 'state' && r.state === STROKE_STATE_RECOVERY;
      if (!inRecovery) await sleep(pollGapMs);
    }
    if (!inRecovery) return null;
    const points: number[] = [];
    for (let b = 0; b < maxBlocks; b++) {
      const r = await ask(encodeGetForcePlotData(), 'plot');
      if (!r || r.kind !== 'plot') break;
      points.push(...r.points);
      if (r.bytes < FORCEPLOT_BLOCK_BYTES) break;
    }
    return points.length > 0 ? points.map((p) => p * LBF_TO_N) : null;
  } catch {
    return null;
  } finally {
    (unsubscribe as (() => void) | null)?.();
  }
}
