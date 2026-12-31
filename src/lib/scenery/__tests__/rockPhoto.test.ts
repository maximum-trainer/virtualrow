import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { NO_ROCK_PHOTO, ROCK_PHOTO_PATH, ROCK_PHOTO_SLOPE, ROCK_PHOTO_TILE_M, ROCK_PHOTO_WGSL, rockPhotoSides, rockPhotoSlope, rockPhotoUrl } from '../rockPhoto';

const part = fc.double({ min: -1, max: 1, noNaN: true });
const normal = fc.tuple(part, part, part).filter((n) => Math.hypot(...n) > 0.1).map(([x, y, z]) => {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l] as const;
});

describe('rockPhotoSides', () => {
  it('shares every face out in full among the three pictures', () => {
    fc.assert(fc.property(normal, (n) => {
      const w = rockPhotoSides(n);
      expect(w[0] + w[1] + w[2]).toBeCloseTo(1, 6);
      expect(Math.min(...w)).toBeGreaterThanOrEqual(0);
    }));
  });

  it('shows one picture alone on a face square to it', () => {
    expect(rockPhotoSides([1, 0, 0])).toEqual([1, 0, 0]);
    expect(rockPhotoSides([0.1, -0.99, 0.1])).toEqual([0, 1, 0]);
  });
});

describe('rockPhotoSlope', () => {
  it('lies in the face the picture is laid on, its top up', () => {
    expect(rockPhotoSlope(0, 0.2, 0.5)).toEqual([0, 0.5, 0.2]);
    expect(rockPhotoSlope(1, 0.2, 0.5)).toEqual([0.2, 0, 0.5]);
    expect(rockPhotoSlope(2, 0.2, 0.5)).toEqual([0.2, 0.5, 0]);
  });
});

describe('the rock photo', () => {
  it('ships where the engine asks for it, within 500 kB', () => {
    expect(rockPhotoUrl().endsWith(`/${ROCK_PHOTO_PATH}`)).toBe(true);
    expect(fs.statSync(`public/${ROCK_PHOTO_PATH}`).size).toBeLessThan(500_000);
  });

  it('is laid at two sizes whose repeats do not line up', () => {
    const ratio = ROCK_PHOTO_TILE_M[1] / ROCK_PHOTO_TILE_M[0];
    expect(Math.abs(ratio - Math.round(ratio))).toBeGreaterThan(0.1);
  });

  it('is plain stone until it has loaded, in the shader as in the twin', () => {
    expect(NO_ROCK_PHOTO).toEqual({ tone: 1, bump: [0, 0, 0] });
    expect(ROCK_PHOTO_WGSL).toContain('var out = RockPhoto(1.0, vec3<f32>(0.0));');
    expect(ROCK_PHOTO_WGSL).toContain('if (textureDimensions(tex).x < 512u) {');
    expect(ROCK_PHOTO_WGSL).toContain(`${ROCK_PHOTO_SLOPE.toFixed(4)} * slope`);
  });
});
