import { describe, expect, it } from 'vitest';
import { START_FETCH_CONCURRENCY, mapWithLimit } from '../mapWithLimit';

describe('mapWithLimit (#870 FR5)', () => {
  it('never runs more than the limit at once, and runs every item', async () => {
    let running = 0;
    let peak = 0;
    const seen: number[] = [];
    await mapWithLimit(Array.from({ length: 40 }, (_, i) => i), 7, async (i) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, (i % 5) + 1));
      seen.push(i);
      running -= 1;
    });
    expect(peak).toBe(7);
    expect(seen.sort((a, b) => a - b)).toEqual(Array.from({ length: 40 }, (_, i) => i));
  });

  it('handles an empty list, and keeps the start under the host limit', async () => {
    await expect(mapWithLimit([], 4, async () => undefined)).resolves.toBeUndefined();
    expect(START_FETCH_CONCURRENCY).toBeLessThanOrEqual(20);
  });
});
