// `depth-near` (docs/graphics-roadmap.md) — the near plane decides depth
// precision at every distance: standard-Z depth32float resolves about
// near × d² / 2²³ m at d. 0.1 m left 20 cm at 600 m, where window panes
// merge into their walls; 0.5 m on every view but the cockpit (whose eye
// sits in the rower's head, the hands 0.3 m off) is five times finer.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { mat4, mat4Perspective } from '../../math/mat4';
import { CAMERA_FAR_M, CAMERA_NEAR_M, CAMERA_NEAR_PRECISE_M, cameraNearFor, depthTunedUniforms, nearFromProjection } from '../cameraRange';

describe('cameraNearFor (depth-near)', () => {
  it('keeps 0.1 m without the flag, on every view', () => {
    for (const view of ['chase', 'side', 'bow', 'stern', 'high', 'cockpit'] as const) {
      expect(cameraNearFor(view, undefined)).toBe(CAMERA_NEAR_M);
      expect(cameraNearFor(view, { 'depth-near': false })).toBe(CAMERA_NEAR_M);
    }
  });

  it('moves it out on every view but the cockpit with the flag', () => {
    for (const view of ['chase', 'side', 'bow', 'stern', 'high'] as const) expect(cameraNearFor(view, { 'depth-near': true })).toBe(CAMERA_NEAR_PRECISE_M);
    expect(cameraNearFor('cockpit', { 'depth-near': true })).toBe(CAMERA_NEAR_M);
  });
});

describe('nearFromProjection', () => {
  it('recovers the near plane a perspective was built with', () => {
    fc.assert(
      fc.property(fc.double({ min: 0.05, max: 2, noNaN: true }), fc.double({ min: 0.3, max: 2, noNaN: true }), (near, fov) => {
        const proj = mat4Perspective(mat4(), fov, 1.7, near, CAMERA_FAR_M);
        expect(nearFromProjection(proj)).toBeCloseTo(near, 6);
      }),
    );
  });
});

describe('depthTunedUniforms', () => {
  it('is the tuning SSAO and DOF were made with at 0.1 m', () => {
    expect(depthTunedUniforms(CAMERA_NEAR_M)).toEqual({ ssaoStrength: 4, dofFocusDepth: 0.995, dofFocusRange: 0.004 });
  });

  it('keeps them on the same distances at another near plane: 1 − depth runs as near / distance', () => {
    const at = depthTunedUniforms(CAMERA_NEAR_PRECISE_M);
    const k = CAMERA_NEAR_PRECISE_M / CAMERA_NEAR_M;
    expect(at.ssaoStrength).toBeCloseTo(4 / k, 9);
    expect(1 - at.dofFocusDepth).toBeCloseTo((1 - 0.995) * k, 9);
    expect(at.dofFocusRange).toBeCloseTo(0.004 * k, 9);
    // The DOF focus stays at the same distance (about 20 m).
    const focusAt = (near: number, d: number) => (near * CAMERA_FAR_M) / (CAMERA_FAR_M - d * (CAMERA_FAR_M - near));
    expect(focusAt(CAMERA_NEAR_PRECISE_M, at.dofFocusDepth)).toBeCloseTo(focusAt(CAMERA_NEAR_M, 0.995), 0);
  });
});
