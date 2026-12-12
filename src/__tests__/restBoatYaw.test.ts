// #1139 FR3 — while it rests the boat turns slightly: the engine adds the
// frame's `restYawRad` to the hull's heading on the course.
import { describe, it, expect } from 'vitest';
import { placeBoat, createPlacement } from '../lib/renderer/engine/characterPlacement';
import { RouteCurve } from '../lib/renderer/math/curve';
import { vec3 } from '../lib/renderer/math/vec3';
import type { RideFrame } from '../lib/renderer/engine/rideFrame';

const curve = new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -100), vec3(0, 0, -200), vec3(0, 0, -300)]);

const frame = (over: Partial<RideFrame> = {}): RideFrame => ({
  paceSPer500: 120,
  distanceMeters: 150,
  cadence: 0,
  isPlaying: true,
  holdBoat: false,
  finished: false,
  intensityFactor: 0,
  elapsedSeconds: 60,
  ghost: null,
  ...over,
});

describe('placeBoat — #1139 rest yaw', () => {
  it('adds restYawRad to the heading and leaves position alone', () => {
    const straight = placeBoat(createPlacement(), curve, frame(), 300, curve.lengthMeters);
    const heading0 = straight.heading;
    const world0 = [...straight.world];
    const turned = placeBoat(createPlacement(), curve, frame({ restYawRad: 0.1 }), 300, curve.lengthMeters);
    expect(turned.heading - heading0).toBeCloseTo(0.1, 9);
    expect([...turned.world]).toEqual(world0);
  });

  it('is a no-op when the frame carries no rest yaw', () => {
    const a = placeBoat(createPlacement(), curve, frame(), 300, curve.lengthMeters);
    const b = placeBoat(createPlacement(), curve, frame({ restYawRad: 0 }), 300, curve.lengthMeters);
    expect(b.heading).toBe(a.heading);
  });
});
