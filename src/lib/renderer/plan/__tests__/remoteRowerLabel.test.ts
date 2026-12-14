// #438 FR5 / AC4 (Dan 12-13: chips like the ghost labels) — each remote
// rower within ~200 m gets a name chip over the hull that fades out towards
// 200 m, is gone off-screen or behind the camera, and reads "Guest" for an
// anonymous rower.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { mat4, mat4LookAt, mat4Multiply, mat4Perspective } from '../../math/mat4';
import { vec3 } from '../../math/vec3';
import { REMOTE_LABEL_FADE_FROM_M, REMOTE_LABEL_MAX_GAP_M, remoteRowerLabel } from '../remoteRowerLabel';

const W = 1280;
const H = 720;
const viewProj = mat4Multiply(
  mat4(),
  mat4Perspective(mat4(), (55 * Math.PI) / 180, W / H, 0.1, 2000),
  mat4LookAt(mat4(), vec3(0, 3, 8), vec3(0, 0, -20), vec3(0, 1, 0)),
);
const base = { playerId: 'p1', displayName: 'Ada', world: [7, 0, -25] as const, gapMeters: 20, alpha: 1, viewProj, width: W, height: H };

describe('remoteRowerLabel (#438 FR5)', () => {
  it('places a full-strength chip over a near remote boat', () => {
    const l = remoteRowerLabel(base);
    expect(l).not.toBeNull();
    expect(l!.text).toBe('Ada');
    expect(l!.id).toBe('p1');
    expect(l!.opacity).toBe(1);
    expect(l!.x).toBeGreaterThan(W / 2);
    expect(l!.y).toBeGreaterThan(0);
    expect(l!.y).toBeLessThan(H / 2);
  });

  it('an anonymous rower reads "Guest"', () => {
    expect(remoteRowerLabel({ ...base, displayName: '  ' })!.text).toBe('Guest');
  });

  it('fades between 120 m and 200 m and is gone past 200 m', () => {
    expect(REMOTE_LABEL_FADE_FROM_M).toBe(120);
    expect(REMOTE_LABEL_MAX_GAP_M).toBe(200);
    expect(remoteRowerLabel({ ...base, gapMeters: -160 })!.opacity).toBeCloseTo(0.5, 5);
    expect(remoteRowerLabel({ ...base, gapMeters: 201 })).toBeNull();
  });

  it('is gone behind the camera or off the canvas', () => {
    expect(remoteRowerLabel({ ...base, world: [0, 0, 30] })).toBeNull();
    expect(remoteRowerLabel({ ...base, world: [400, 0, -25] })).toBeNull();
  });

  it('follows a stale hull\'s fade', () => {
    expect(remoteRowerLabel({ ...base, alpha: 0.4 })!.opacity).toBeCloseTo(0.4, 5);
    expect(remoteRowerLabel({ ...base, alpha: 0 })).toBeNull();
  });

  it('law: opacity never rises as the gap grows', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 199, noNaN: true }), fc.double({ min: 0, max: 199, noNaN: true }), (a, b) => {
        const [near, far] = a <= b ? [a, b] : [b, a];
        const n = remoteRowerLabel({ ...base, gapMeters: near });
        const f = remoteRowerLabel({ ...base, gapMeters: far });
        expect((f?.opacity ?? 0) <= (n?.opacity ?? 0) + 1e-9).toBe(true);
      }),
    );
  });

  it('#1409 (RR-12) FR4 — carries a race colour for the border, and ignores anything else', () => {
    expect(remoteRowerLabel({ ...base, colour: '#D55E00' })!.colour).toBe('#D55E00');
    expect(remoteRowerLabel({ ...base, colour: 'red; background:url(x)' })!.colour).toBeUndefined();
    expect(remoteRowerLabel(base)!.colour).toBeUndefined();
  });
});
