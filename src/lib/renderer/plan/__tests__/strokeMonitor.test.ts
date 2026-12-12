// #1142 FR5 — the stroke coach's readout, its raster and its refresh.
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  createStrokeMonitor,
  MONITOR_MIN_INTERVAL_S,
  rasterStrokeMonitor,
  readStrokeMonitor,
  strokeMonitorReadout,
} from '../strokeMonitor';

describe('stroke coach readout (#1142 FR5)', () => {
  it('formats a split as m:ss and the rate as whole strokes', () => {
    expect(strokeMonitorReadout(118, 24.4)).toEqual({ split: '1:58', rate: '24' });
    expect(strokeMonitorReadout(125.9, 31.6)).toEqual({ split: '2:05', rate: '32' });
    expect(strokeMonitorReadout(605, 9)).toEqual({ split: '10:05', rate: '9' });
  });

  it('shows dashes with nothing to show', () => {
    expect(strokeMonitorReadout(0, 0)).toEqual({ split: '-:--', rate: '--' });
    expect(strokeMonitorReadout(Number.NaN, Number.POSITIVE_INFINITY)).toEqual({ split: '-:--', rate: '--' });
  });

  it('reads back whatever split and rate it rastered (property)', () => {
    fc.assert(
      fc.property(fc.double({ min: 60, max: 5999, noNaN: true }), fc.integer({ min: 1, max: 99 }), (pace, rate) => {
        const readout = strokeMonitorReadout(pace, rate);
        expect(readStrokeMonitor(rasterStrokeMonitor(readout))).toEqual(readout);
      }),
      { numRuns: 200 },
    );
    expect(readStrokeMonitor(rasterStrokeMonitor(strokeMonitorReadout(0, 0)))).toEqual({ split: '-:--', rate: '--' });
  });
});

describe('Scenario: Monitor shows live numbers in cockpit view (#1142 AC)', () => {
  it('Given a live split of 1:58, the monitor texture shows "1:58" within 1 s', () => {
    const monitor = createStrokeMonitor();
    // Rowing at 2:05 for a while...
    let pixels = monitor.update(10, 125, 22);
    for (let t = 10.016; t < 12; t += 1 / 60) pixels = monitor.update(t, 125, 22) ?? pixels;
    expect(readStrokeMonitor(pixels!).split).toBe('2:05');
    // ...then the split drops to 1:58 at t = 12 s.
    let shownAt: number | null = null;
    for (let t = 12; t < 14; t += 1 / 60) {
      const next = monitor.update(t, 118, 24);
      if (next) pixels = next;
      if (shownAt === null && readStrokeMonitor(pixels!).split === '1:58') shownAt = t;
    }
    expect(shownAt).not.toBeNull();
    expect(shownAt! - 12).toBeLessThan(1);
    expect(readStrokeMonitor(pixels!).rate).toBe('24');
  });

  it('writes the texture at most four times a second, and not at all when nothing changed', () => {
    const monitor = createStrokeMonitor();
    let writes = 0;
    for (let i = 0; i < 600; i += 1) {
      // A split that changes every frame (10 s of a noisy 1:58–2:02).
      if (monitor.update(i / 60, 118 + (i % 5), 24)) writes += 1;
    }
    expect(writes).toBeLessThanOrEqual(Math.ceil(10 / MONITOR_MIN_INTERVAL_S) + 1);
    const steady = createStrokeMonitor();
    steady.update(0, 118, 24);
    for (let i = 1; i < 120; i += 1) expect(steady.update(i / 60, 118.4, 24.2)).toBeNull();
  });
});
