import { describe, expect, it } from 'vitest';
import type { RideFrame } from '../rideFrame';

/**
 * #1191 — RideFrame is a structural interface, not a class. The tests
 * here lock in that the optional fields added by #1191 do not break
 * the existing shape: an older shell (no ghostElapsedSeconds, no
 * ghostLabels) still constructs a valid frame.
 */

describe('RideFrame shape', () => {
  it('still accepts a minimal frame without the #1191 additions', () => {
    const f: RideFrame = {
      paceSPer500: 0,
      distanceMeters: 0,
      cadence: 0,
      isPlaying: false,
      holdBoat: false,
      finished: false,
      intensityFactor: 0,
      elapsedSeconds: 0,
      ghost: null,
    };
    expect(f.ghostElapsedSeconds).toBeUndefined();
    expect(f.ghostLabels).toBeUndefined();
  });

  it('carries #1191 FR3/FR6 fields when provided', () => {
    const f: RideFrame = {
      paceSPer500: 0,
      distanceMeters: 0,
      cadence: 0,
      isPlaying: true,
      holdBoat: false,
      finished: false,
      intensityFactor: 1,
      elapsedSeconds: 10,
      ghost: null,
      ghostElapsedSeconds: 12,
      ghostLabels: ['2:00', '1:45', null],
    };
    expect(f.ghostElapsedSeconds).toBe(12);
    expect(f.ghostLabels).toEqual(['2:00', '1:45', null]);
  });
});
