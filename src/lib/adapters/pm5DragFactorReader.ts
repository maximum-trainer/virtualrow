/**
 * Read the PM5's drag factor over CSAFE (#1147 FR2).
 *
 * Writes CSAFE_PM_GET_DRAGFACTOR to the control transmit characteristic and
 * waits for the answer on control receive. Resolves `null` on a timeout, a
 * failed write, or a PM5 that has not spun its flywheel since power-on
 * (it answers 0): the caller treats all three as "not known yet".
 */
import { encodeGetDragFactor, parseDragFactorResponse } from './pm5Csafe';

export interface Pm5ControlIo {
  /** Write bytes to CE060021. */
  write(bytes: Uint8Array<ArrayBuffer>): Promise<void>;
  /** Listen on CE060022; resolves with an unsubscribe. */
  subscribe(listener: (bytes: Uint8Array) => void): Promise<() => void>;
}

export const DRAG_FACTOR_READ_TIMEOUT_MS = 2000;

export async function readPm5DragFactor(
  io: Pm5ControlIo,
  timeoutMs: number = DRAG_FACTOR_READ_TIMEOUT_MS,
): Promise<number | null> {
  let unsubscribe: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const answer = new Promise<number | null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
      void io
        .subscribe((bytes) => {
          const df = parseDragFactorResponse(bytes);
          if (df !== null) resolve(df);
        })
        .then((off) => {
          unsubscribe = off;
        }, () => resolve(null));
    });
    // Let the subscription settle before writing, so a fast answer is heard.
    await Promise.resolve();
    await io.write(encodeGetDragFactor());
    const df = await answer;
    return df !== null && df > 0 ? df : null;
  } catch {
    return null;
  } finally {
    if (timer !== null) clearTimeout(timer);
    (unsubscribe as (() => void) | null)?.();
  }
}
