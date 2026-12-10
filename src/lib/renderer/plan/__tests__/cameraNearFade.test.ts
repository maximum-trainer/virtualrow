/**
 * #1135 RV-16 FR2 — camera near-cone fade laws.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  CAMERA_NEAR_CONE_HALF_ANGLE_RAD,
  CAMERA_NEAR_CONE_METERS,
  CAMERA_NEAR_FADE_ALPHA,
  MIN_NEAR_LANE_SPACING_M,
  NEAR_LANE_RADIUS_M,
  cameraNearFadeAlpha,
  expandNearLane,
} from '../cameraNearFade';

const cone = {
  camera: [0, 1.5, 0] as const,
  forward: [0, 0, -1] as const,
  nearMeters: CAMERA_NEAR_CONE_METERS,
  halfAngleRad: CAMERA_NEAR_CONE_HALF_ANGLE_RAD,
};

describe('cameraNearFadeAlpha', () => {
  it('fades a hull directly in the near cone to 0.2', () => {
    const alpha = cameraNearFadeAlpha(cone, [0, 1.5, -3], 1);
    expect(alpha).toBe(CAMERA_NEAR_FADE_ALPHA);
  });

  it('does not fade a hull beyond the near cone', () => {
    const alpha = cameraNearFadeAlpha(cone, [0, 1.5, -40], 1);
    expect(alpha).toBe(1);
  });

  it('does not fade a hull behind the camera', () => {
    const alpha = cameraNearFadeAlpha(cone, [0, 1.5, 5], 1);
    expect(alpha).toBe(1);
  });

  it('does not fade a hull outside the cone half-angle', () => {
    // 90° off the axis at 3 m forward is way outside a 55° cone.
    const alpha = cameraNearFadeAlpha(cone, [50, 1.5, -3], 1);
    expect(alpha).toBe(1);
  });

  it('a hullRadius slack extends the trigger (hull touching the cone fades)', () => {
    // 6.5 m is just past the near depth; a 1 m hullRadius pulls it back.
    const alpha = cameraNearFadeAlpha(cone, [0, 1.5, -6.5], 1);
    expect(alpha).toBe(CAMERA_NEAR_FADE_ALPHA);
    const alphaNoSlack = cameraNearFadeAlpha(cone, [0, 1.5, -6.5], 0);
    expect(alphaNoSlack).toBe(1);
  });

  it('is in {0.2, 1} for every plausible camera-hull pair', () => {
    fc.assert(
      fc.property(
        fc.tuple(
          fc.float({ min: -50, max: 50, noNaN: true }),
          fc.float({ min: -5, max: 5, noNaN: true }),
          fc.float({ min: -50, max: 50, noNaN: true }),
        ),
        fc.float({ min: 0, max: 2, noNaN: true }),
        (centre, radius) => {
          const alpha = cameraNearFadeAlpha(cone, centre, radius);
          return alpha === CAMERA_NEAR_FADE_ALPHA || alpha === 1;
        },
      ),
      { numRuns: 60 },
    );
  });
});

describe('expandNearLane', () => {
  it('pushes a too-near starboard lane out to the min spacing', () => {
    expect(expandNearLane(3, 5)).toBe(MIN_NEAR_LANE_SPACING_M);
  });

  it('pushes a too-near port lane out to the min spacing (negative)', () => {
    expect(expandNearLane(-3, 5)).toBe(-MIN_NEAR_LANE_SPACING_M);
  });

  it('leaves a far-away lane untouched', () => {
    expect(expandNearLane(3, NEAR_LANE_RADIUS_M + 1)).toBe(3);
  });

  it('leaves a well-spaced near lane untouched', () => {
    expect(expandNearLane(12, 5)).toBe(12);
  });

  it('result magnitude is ≥ MIN_NEAR_LANE_SPACING_M whenever it is within the near radius', () => {
    fc.assert(
      fc.property(
        fc.float({ min: -20, max: 20, noNaN: true }).filter((v) => v !== 0),
        fc.float({ min: -NEAR_LANE_RADIUS_M, max: NEAR_LANE_RADIUS_M, noNaN: true }),
        (lane, fwd) => {
          const out = expandNearLane(lane, fwd);
          return Math.abs(out) >= MIN_NEAR_LANE_SPACING_M && Math.sign(out) === Math.sign(lane);
        },
      ),
      { numRuns: 40 },
    );
  });
});
