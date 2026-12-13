import { sceneryFogTransmittance } from '../../engine/shaderSnippets';
import { describe, expect, it } from 'vitest';
import {
  ALWAYS_REVEALED,
  computeRevealVisibility,
  FOG_HIDDEN_TRANSMITTANCE,
  packRevealUniform,
  revealAlpha,
  SCENERY_REVEAL_SECONDS,
  SCENERY_VISIBILITY_METRES,
} from '../sceneryReveal';

// #726 VP-08 FR3 — a model registered mid-ride fades in per instance over
// 1.5 s instead of appearing at full opacity; the shader mirrors this.
describe('revealAlpha (#726 FR3)', () => {
  it('is 0 on the frame the model registers', () => {
    expect(revealAlpha(10, 10, 50)).toBe(0);
  });

  // #1189 FR2 — the fade lengthened from 1.5 s to 4 s so a reveal that
  // does land inside the frustum reads as fog settling, not a model
  // arriving. The shader uses the same constant via packRevealUniform.
  it('ramps linearly over SCENERY_REVEAL_SECONDS (4 s after #1189 FR2)', () => {
    expect(SCENERY_REVEAL_SECONDS).toBe(4);
    expect(revealAlpha(12, 10, 50)).toBeCloseTo(0.5, 6);
    expect(revealAlpha(14, 10, 50)).toBe(1);
    expect(revealAlpha(30, 10, 50)).toBe(1);
  });

  it('never goes negative before the reveal time', () => {
    expect(revealAlpha(9, 10, 50)).toBe(0);
  });

  it('skips the fade beyond the visibility distance', () => {
    expect(revealAlpha(10, 10, SCENERY_VISIBILITY_METRES + 1)).toBe(1);
    expect(revealAlpha(10, 10, SCENERY_VISIBILITY_METRES)).toBe(0);
  });

  it('treats ALWAYS_REVEALED as fully visible from the first frame', () => {
    expect(revealAlpha(0, ALWAYS_REVEALED, 0)).toBe(1);
  });

  it('takes a custom fade length and visibility', () => {
    expect(revealAlpha(1, 0, 5, { fadeSeconds: 2, visibilityMetres: 100 })).toBeCloseTo(0.5, 6);
    expect(revealAlpha(0, 0, 101, { fadeSeconds: 2, visibilityMetres: 100 })).toBe(1);
  });
});

describe('packRevealUniform (#726 FR3)', () => {
  it('packs reveal time, fade seconds and visibility for the shader', () => {
    const out = packRevealUniform(12.5);
    expect(Array.from(out)).toEqual([12.5, SCENERY_REVEAL_SECONDS, SCENERY_VISIBILITY_METRES, 0]);
  });

  it('writes into a supplied array', () => {
    const out = new Float32Array(4);
    expect(packRevealUniform(3, out)).toBe(out);
    expect(out[0]).toBe(3);
  });
});

// #1189 FR6 — a reveal's visibility at register time: distance to the
// nearest instance, frustum, fog transmittance, and the `visibleAtReveal`
// summary that drives `__ROWER3D_SCENERY.visibleReveals`.
describe('computeRevealVisibility (#1189 FR6)', () => {
  const baseline = {
    eyeX: 0,
    eyeZ: 0,
    forwardX: 0,
    forwardZ: -1,
    halfFovRadians: Math.PI / 3, // 60° half-fov, ~120° wide
    fogDensity: 0.0005,
  };

  it('measures the nearest instance and places it inside the fog/frustum window', () => {
    // Nearest instance 500 m straight ahead.
    const xz = new Float32Array([0, -1200, 0, -500, 0, -900]);
    const v = computeRevealVisibility({ ...baseline, instanceXZ: xz });
    expect(v.distanceMeters).toBeCloseTo(500, 6);
    expect(v.inFrustum).toBe(true);
    // #1221 — the mesh shader's haze at 500 m: ground haze times aerial fog.
    expect(v.fogTransmittance).toBeCloseTo(sceneryFogTransmittance(500, 0.0005), 6);
    expect(v.fogTransmittance).toBeGreaterThan(0.3);
    expect(v.visibleAtReveal).toBe(true);
  });

  it('flags a reveal behind the boat as not in frustum', () => {
    const xz = new Float32Array([0, 400]); // behind +Z while forward is -Z
    const v = computeRevealVisibility({ ...baseline, instanceXZ: xz });
    expect(v.inFrustum).toBe(false);
    expect(v.visibleAtReveal).toBe(false);
  });

  it('flags a reveal beyond fog visibility as not visible', () => {
    const xz = new Float32Array([0, -1750]); // past the ground haze's end (1700 m)
    const v = computeRevealVisibility({ ...baseline, instanceXZ: xz });
    expect(v.fogTransmittance).toBe(0);
    expect(v.fogTransmittance).toBeLessThan(FOG_HIDDEN_TRANSMITTANCE);
    expect(v.visibleAtReveal).toBe(false);
  });

  it('flags a reveal beyond the draw distance as not visible even in the clear', () => {
    const xz = new Float32Array([0, -300]);
    const v = computeRevealVisibility({ ...baseline, instanceXZ: xz, drawDistance: 100 });
    expect(v.inFrustum).toBe(true);
    expect(v.visibleAtReveal).toBe(false);
  });

  it('reads frame.fog as the density it is, so a reveal in plain view counts (#1221)', () => {
    // The engine's baseline fog.y; the old near/far reading put every
    // reveal at transmittance 0 and visibleReveals never moved.
    const v = computeRevealVisibility({ ...baseline, fogDensity: 0.0005, instanceXZ: new Float32Array([0, -200]) });
    expect(v.visibleAtReveal).toBe(true);
  });

  it('keeps a haze-exempt silhouette visible past the ground haze', () => {
    const v = computeRevealVisibility({ ...baseline, fogExempt: true, instanceXZ: new Float32Array([0, -1750]) });
    expect(v.fogTransmittance).toBe(1);
    expect(v.visibleAtReveal).toBe(true);
  });

  it('returns Infinity distance and not-visible for an empty instance list', () => {
    const v = computeRevealVisibility({ ...baseline, instanceXZ: new Float32Array(0) });
    expect(v.distanceMeters).toBe(Infinity);
    expect(v.visibleAtReveal).toBe(false);
  });
});
