import { describe, expect, it } from 'vitest';
import { measureBoatSpeed, type SpeedClock } from '../boatSpeed';

const freshClock = (): SpeedClock => ({ lastSpeedTime: -1, lastDistanceMeters: 0 });

describe('measureBoatSpeed', () => {
  it('reads zero on the first sample but still takes it', () => {
    const clock = freshClock();
    const speed = measureBoatSpeed(clock, { time: 10, distanceMeters: 90, rowing: true });
    expect(speed).toBe(0);
    expect(clock).toEqual({ lastSpeedTime: 10, lastDistanceMeters: 90 });
  });

  it('reads metres per second across the gap', () => {
    const clock = freshClock();
    measureBoatSpeed(clock, { time: 10, distanceMeters: 90, rowing: true });
    expect(measureBoatSpeed(clock, { time: 15, distanceMeters: 100, rowing: true })).toBe(2);
  });

  it('reads zero while not rowing, but still advances the clock', () => {
    const clock = freshClock();
    measureBoatSpeed(clock, { time: 10, distanceMeters: 90, rowing: true });
    const speed = measureBoatSpeed(clock, { time: 20, distanceMeters: 95, rowing: false });
    expect(speed).toBe(0);
    expect(clock.lastDistanceMeters).toBe(95);
    expect(clock.lastSpeedTime).toBe(20);
    // The pause is not averaged over: the next rowing sample starts from 95 m.
    expect(measureBoatSpeed(clock, { time: 25, distanceMeters: 105, rowing: true })).toBe(2);
  });

  it('never reads negative when distance shrinks', () => {
    const clock = freshClock();
    measureBoatSpeed(clock, { time: 10, distanceMeters: 100, rowing: true });
    expect(measureBoatSpeed(clock, { time: 11, distanceMeters: 90, rowing: true })).toBe(0);
  });
});
