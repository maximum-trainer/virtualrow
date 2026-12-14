/**
 * #1109 FR1 / D1 — the third force-curve source: reading a stroke's curve
 * over CSAFE when the PM5 sends no curve notifications (AC7).
 */
import { describe, it, expect, vi } from 'vitest';
import { readForceCurveByCommand } from '../lib/adapters/pm5ForceCurveReader';
import type { Pm5ControlIo } from '../lib/adapters/pm5DragFactorReader';
import { LBF_TO_N } from '../lib/adapters/forceCurveAssembler';
import {
  buildCsafeFrame,
  encodeGetForcePlotData,
  encodeGetStrokeState,
  parseForceCurveReply,
} from '../lib/adapters/pm5Csafe';

const stateReply = (state: number) => buildCsafeFrame([0x01, 0x1a, 0x03, 0xbf, 0x01, state]);
const plotReply = (points: readonly number[]) => {
  const bytes = points.flatMap((p) => [p & 0xff, (p >> 8) & 0xff]);
  return buildCsafeFrame([0x01, 0x1a, 2 + 1 + bytes.length, 0x6b, 1 + bytes.length, bytes.length, ...bytes]);
};

/** A fake PM5: answers stroke state from `states` in turn, then force-plot blocks from `blocks`. */
function fakePm5(states: number[], blocks: number[][], opts: { silent?: boolean } = {}) {
  const listeners = new Set<(b: Uint8Array) => void>();
  const writes: number[][] = [];
  const io: Pm5ControlIo = {
    write: vi.fn(async (bytes: Uint8Array<ArrayBuffer>) => {
      writes.push([...bytes]);
      if (opts.silent) return;
      const isState = bytes[3] === 0xbf;
      const reply = isState ? stateReply(states.shift() ?? 4) : plotReply(blocks.shift() ?? []);
      queueMicrotask(() => listeners.forEach((l) => l(reply)));
    }),
    subscribe: vi.fn(async (l: (b: Uint8Array) => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    }),
  };
  return { io, writes, listeners };
}

const fast = { sleep: async () => {}, replyTimeoutMs: 20 };

describe('CSAFE force-curve frames (#1109)', () => {
  it('encodes GET_STROKESTATE and GET_FORCEPLOTDATA(32) in the 0x1A wrapper', () => {
    expect([...encodeGetStrokeState()]).toEqual([0xf1, 0x1a, 0x01, 0xbf, 0x1a ^ 0x01 ^ 0xbf, 0xf2]);
    expect([...encodeGetForcePlotData()]).toEqual([0xf1, 0x1a, 0x03, 0x6b, 0x01, 0x20, 0x1a ^ 0x03 ^ 0x6b ^ 0x01 ^ 0x20, 0xf2]);
  });

  it('parses a stroke-state reply and a force-plot reply (points LSB first)', () => {
    expect(parseForceCurveReply(stateReply(4))).toEqual({ kind: 'state', state: 4 });
    expect(parseForceCurveReply(plotReply([300, 2]))).toEqual({ kind: 'plot', bytes: 4, points: [300, 2] });
    expect(parseForceCurveReply(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});

describe('readForceCurveByCommand (#1109 AC7)', () => {
  it('waits for the recovery, then reads blocks until a short one', async () => {
    const full = Array.from({ length: 16 }, (_, i) => 10 + i);
    const pm5 = fakePm5([2, 3, 4], [full, [99, 50, 5]]);
    const curve = await readForceCurveByCommand(pm5.io, fast);
    expect(curve?.map((n) => Math.round(n / LBF_TO_N))).toEqual([...full, 99, 50, 5]);
    expect(pm5.writes.filter((w) => w[3] === 0xbf)).toHaveLength(3);
    expect(pm5.writes.filter((w) => w[3] === 0x6b)).toHaveLength(2);
    expect(pm5.listeners.size).toBe(0);
  });

  it('is null when the PM5 does not answer', async () => {
    expect(await readForceCurveByCommand(fakePm5([], [], { silent: true }).io, fast)).toBeNull();
  });

  it('is null when the stroke never reaches its recovery', async () => {
    const pm5 = fakePm5([2, 2, 2, 2], []);
    expect(await readForceCurveByCommand(pm5.io, { ...fast, maxStatePolls: 4 })).toBeNull();
  });

  it('is null on an empty plot', async () => {
    expect(await readForceCurveByCommand(fakePm5([4], [[]]).io, fast)).toBeNull();
  });
});
