/**
 * #1147 FR4 — the bounded window the live HR chart reads.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { RingBuffer, HR_CHART_WINDOW } from '../lib/domain/ringBuffer';

describe('RingBuffer (#1147 FR4)', () => {
  it('keeps the last N items, oldest first', () => {
    const rb = new RingBuffer<number>(3);
    [1, 2, 3, 4, 5].forEach((n) => rb.push(n));
    expect(rb.toArray()).toEqual([3, 4, 5]);
    expect(rb.size).toBe(3);
    expect(rb.last()).toBe(5);
  });

  it('is empty after clear', () => {
    const rb = new RingBuffer<number>(2);
    rb.push(1);
    rb.clear();
    expect(rb.toArray()).toEqual([]);
    expect(rb.last()).toBeUndefined();
  });

  it('rejects a capacity that is not a positive integer', () => {
    expect(() => new RingBuffer(0)).toThrow(RangeError);
    expect(() => new RingBuffer(1.5)).toThrow(RangeError);
  });

  it('the HR chart window is 120 samples', () => {
    expect(HR_CHART_WINDOW).toBe(120);
  });

  it('law: toArray() equals the last `capacity` items pushed', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 50 }), fc.array(fc.integer(), { maxLength: 300 }), (cap, items) => {
        const rb = new RingBuffer<number>(cap);
        items.forEach((n) => rb.push(n));
        expect(rb.toArray()).toEqual(items.slice(-cap));
        expect(rb.size).toBe(Math.min(cap, items.length));
      }),
    );
  });
});
