/**
 * #1147 FR2 — reading the PM5 drag factor at connect, over CSAFE.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readPm5DragFactor, type Pm5ControlIo, DRAG_FACTOR_READ_TIMEOUT_MS } from '../lib/adapters/pm5DragFactorReader';
import { buildCsafeFrame } from '../lib/adapters/pm5Csafe';

/** A fake PM5 control service answering GET_DRAGFACTOR with `df`. */
function fakePm5(df: number | 'silent' | 'write-fails') {
  const listeners = new Set<(b: Uint8Array) => void>();
  const writes: number[][] = [];
  const io: Pm5ControlIo = {
    write: vi.fn(async (bytes: Uint8Array<ArrayBuffer>) => {
      writes.push([...bytes]);
      if (df === 'write-fails') throw new Error('GATT operation failed');
      if (df === 'silent') return;
      const reply = buildCsafeFrame([0x01, 0x1a, 0x03, 0xc1, 0x01, df]);
      queueMicrotask(() => listeners.forEach((l) => l(reply)));
    }),
    subscribe: vi.fn(async (l: (b: Uint8Array) => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    }),
  };
  return { io, writes, listeners };
}

describe('readPm5DragFactor (#1147 FR2)', () => {
  afterEach(() => vi.useRealTimers());

  it('writes GET_DRAGFACTOR and resolves the answer', async () => {
    const pm5 = fakePm5(128);
    expect(await readPm5DragFactor(pm5.io)).toBe(128);
    expect(pm5.writes).toEqual([[0xf1, 0x1a, 0x01, 0xc1, 0xda, 0xf2]]);
    expect(pm5.listeners.size).toBe(0); // unsubscribed
  });

  it('treats 0 (flywheel not spun yet) as unknown', async () => {
    expect(await readPm5DragFactor(fakePm5(0).io)).toBeNull();
  });

  it('resolves null when the write fails', async () => {
    expect(await readPm5DragFactor(fakePm5('write-fails').io)).toBeNull();
  });

  it('resolves null when the PM5 never answers', async () => {
    vi.useFakeTimers();
    const pm5 = fakePm5('silent');
    const pending = readPm5DragFactor(pm5.io);
    await vi.advanceTimersByTimeAsync(DRAG_FACTOR_READ_TIMEOUT_MS + 1);
    expect(await pending).toBeNull();
    expect(pm5.listeners.size).toBe(0);
  });
});
