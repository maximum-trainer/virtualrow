import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { fogVisibleMeters, sceneryVisibleFromPose, visibleFromPose, type StartPose } from '../startVisibility';
import { sceneryFogTransmittance } from '../shaderSnippets';
import { FOG_HIDDEN_TRANSMITTANCE } from '../../passes/sceneryReveal';
import { GROUND_HAZE_END_M, GROUND_HAZE_START_M } from '../../plan/groundPlane';
import type { SceneryStreamEntry } from '../sceneryStreamPlan';

// #1221 (#1189 FR3) — the start loader awaits what the start camera can see:
// in its frustum, inside fog visibility (transmittance >= 5 %), inside the
// model's own draw distance and the far plane.

const pose: StartPose = {
  eyeX: 0,
  eyeZ: 10,
  forwardX: 0,
  forwardZ: -1,
  halfFovRadians: Math.PI / 4,
  fogDensity: 0.0005,
  farPlane: 5000,
};

const entry = (id: string, ...xz: number[]): SceneryStreamEntry => ({
  id,
  triggerDistanceMeters: 0,
  instanceXZ: new Float32Array(xz),
});

const none = { drawDistanceFor: () => 0, radiusFor: () => 0 };

describe('visibleFromPose (#1221)', () => {
  it('accepts an instance straight ahead inside fog range', () => {
    expect(visibleFromPose(new Float32Array([0, -1500]), pose, 0, 0)).toBe(true);
  });

  it('rejects an instance behind the camera', () => {
    expect(visibleFromPose(new Float32Array([0, 300]), pose, 0, 0)).toBe(false);
  });

  it('rejects an instance outside the horizontal half-FOV', () => {
    // 60 degrees off axis at 45 degrees half-FOV.
    const a = (60 * Math.PI) / 180;
    expect(visibleFromPose(new Float32Array([Math.sin(a) * 400, 10 - Math.cos(a) * 400]), pose, 0, 0)).toBe(false);
  });

  it('widens the frustum by the model radius', () => {
    // 47 degrees off axis, 50 m away, 5 m radius: the edge pokes into view.
    const a = (47 * Math.PI) / 180;
    const xz = new Float32Array([Math.sin(a) * 50, 10 - Math.cos(a) * 50]);
    expect(visibleFromPose(xz, pose, 0, 0)).toBe(false);
    expect(visibleFromPose(xz, pose, 0, 5)).toBe(true);
  });

  it('rejects an instance past fog visibility (transmittance < 5 %)', () => {
    const v = fogVisibleMeters(pose.fogDensity);
    expect(visibleFromPose(new Float32Array([0, 10 - (v - 5)]), pose, 0, 0)).toBe(true);
    expect(visibleFromPose(new Float32Array([0, 10 - (v + 5)]), pose, 0, 0)).toBe(false);
  });

  it('puts fog visibility where the shader haze leaves 5 %, inside the ground haze band', () => {
    const v = fogVisibleMeters(pose.fogDensity);
    expect(v).toBeGreaterThan(GROUND_HAZE_START_M);
    expect(v).toBeLessThan(GROUND_HAZE_END_M);
    expect(sceneryFogTransmittance(v, pose.fogDensity)).toBeCloseTo(FOG_HIDDEN_TRANSMITTANCE, 3);
  });

  it('thicker fog pulls visibility in', () => {
    expect(fogVisibleMeters(0.002)).toBeLessThan(fogVisibleMeters(0.0005));
  });

  it('lets a haze-exempt silhouette reach the far plane', () => {
    expect(visibleFromPose(new Float32Array([0, 10 - 4000]), pose, 0, 0)).toBe(false);
    expect(visibleFromPose(new Float32Array([0, 10 - 4000]), pose, 0, 0, true)).toBe(true);
  });

  it('rejects an instance past its own draw distance', () => {
    expect(visibleFromPose(new Float32Array([0, 10 - 300]), pose, 250, 0)).toBe(false);
    expect(visibleFromPose(new Float32Array([0, 10 - 200]), pose, 250, 0)).toBe(true);
  });

  it('rejects an instance past the far plane, even haze-exempt', () => {
    expect(visibleFromPose(new Float32Array([0, 10 - 5200]), pose, 0, 0, true)).toBe(false);
  });

  it('accepts a model the eye stands inside', () => {
    expect(visibleFromPose(new Float32Array([0, 12]), pose, 0, 5)).toBe(true);
  });

  it('accepts a model if any instance is visible, not just the nearest', () => {
    // Nearest is behind; a farther one is ahead.
    expect(visibleFromPose(new Float32Array([0, 40, 0, -600]), pose, 0, 0)).toBe(true);
  });

  it('is monotone in fog: clearer air never hides a model (property)', () => {
    fc.assert(
      fc.property(
        fc.float({ min: -3000, max: 3000, noNaN: true }),
        fc.float({ min: -3000, max: 3000, noNaN: true }),
        fc.float({ min: Math.fround(0.0001), max: Math.fround(0.01), noNaN: true }),
        fc.float({ min: 0, max: 1, noNaN: true }),
        (x, z, density, thinner) => {
          const xz = new Float32Array([x, z]);
          const near = { ...pose, fogDensity: density };
          const clearer = { ...pose, fogDensity: density * thinner };
          return !visibleFromPose(xz, near, 0, 0) || visibleFromPose(xz, clearer, 0, 0);
        },
      ),
    );
  });

  it('never accepts an instance squarely behind the eye (property)', () => {
    fc.assert(
      fc.property(fc.float({ min: 1, max: 4000, noNaN: true }), (d) =>
        !visibleFromPose(new Float32Array([0, 10 + d]), pose, 0, 0)),
    );
  });
});

describe('sceneryVisibleFromPose (#1221)', () => {
  it('lists the plan models the start camera can see, in plan order', () => {
    const plan = [
      entry('ahead-near', 0, -100),
      entry('behind', 0, 400),
      entry('off-axis', 800, 0),
      entry('ahead-far', 0, -1400),
      entry('past-fog', 0, -2500),
      entry('ridge@far', 0, -3500),
    ];
    expect(sceneryVisibleFromPose(plan, pose, none)).toEqual(['ahead-near', 'ahead-far']);
    expect(sceneryVisibleFromPose(plan, pose, { ...none, fogExemptFor: (id) => id.endsWith('@far') })).toEqual([
      'ahead-near',
      'ahead-far',
      'ridge@far',
    ]);
  });

  it('skips entries without instance positions', () => {
    expect(sceneryVisibleFromPose([{ id: 'x', triggerDistanceMeters: 0 }], pose, none)).toEqual([]);
  });

  it('applies each model its own draw distance and radius', () => {
    const plan = [entry('e01-oak', 0, -500), entry('c01-bridge', 0, -500)];
    const opts = {
      drawDistanceFor: (id: string) => (id.startsWith('e') ? 400 : 0),
      radiusFor: () => 0,
    };
    expect(sceneryVisibleFromPose(plan, pose, opts)).toEqual(['c01-bridge']);
  });
});
