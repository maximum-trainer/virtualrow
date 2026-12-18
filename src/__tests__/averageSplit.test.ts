import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { averageSplitSeconds, formatRaceTime } from '../lib/domain/race';

// #1525 (UX-17) FR1 — the average split from race time and distance.
describe('averageSplitSeconds', () => {
  it('8:00.0 over 2,000 m is 2:00.0 /500m', () => {
    expect(averageSplitSeconds(480, 2000)).toBe(120);
    expect(formatRaceTime(averageSplitSeconds(480, 2000)!)).toBe('2:00.0');
  });
  it('is null without a time or a distance', () => {
    expect(averageSplitSeconds(null, 2000)).toBeNull();
    expect(averageSplitSeconds(480, 0)).toBeNull();
  });
  it('law: split x distance / 500 gives the time back', () => {
    fc.assert(
      fc.property(fc.double({ min: 60, max: 3600, noNaN: true }), fc.integer({ min: 250, max: 10_000 }), (t, d) => {
        return Math.abs(averageSplitSeconds(t, d)! * (d / 500) - t) < 1e-6;
      }),
    );
  });
});
