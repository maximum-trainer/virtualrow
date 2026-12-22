import { describe, expect, it } from 'vitest';
import { copyRideFrame, type RideFrame } from '../rideFrame';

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

// #1425 (RR-27) — the scratch copy the engine places from keeps the start
// direction and a part-way start's offset.
describe('copyRideFrame', () => {
  const frame = (over: Partial<RideFrame> = {}): RideFrame => ({
    paceSPer500: 120,
    distanceMeters: 50,
    cadence: 24,
    isPlaying: true,
    holdBoat: false,
    finished: false,
    intensityFactor: 1,
    elapsedSeconds: 10,
    ghost: null,
    ...over,
  });

  it('copies the start direction and offset, and clears them when the source has none', () => {
    const dst = frame();
    copyRideFrame(dst, frame({ startDirection: -1, startOffsetM: 270, laneOffsetM: 4 }));
    expect(dst.startDirection).toBe(-1);
    expect(dst.startOffsetM).toBe(270);
    expect(dst.laneOffsetM).toBe(4);
    copyRideFrame(dst, frame());
    expect(dst.startDirection).toBeUndefined();
    expect(dst.startOffsetM).toBeUndefined();
  });
});

describe('copyRideFrame (#1609)', () => {
  it("carries the camera nudge with the view", () => {
    const base: RideFrame = {
      paceSPer500: 0,
      distanceMeters: 0,
      cadence: 0,
      isPlaying: true,
      holdBoat: false,
      finished: false,
      intensityFactor: 1,
      elapsedSeconds: 0,
      ghost: null,
    };
    const dst = copyRideFrame({ ...base }, { ...base, view: 'side', cameraNudge: { distance: 1.4, orbitDeg: -20 } });
    expect(dst.view).toBe('side');
    expect(dst.cameraNudge).toEqual({ distance: 1.4, orbitDeg: -20 });
  });
});
