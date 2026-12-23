import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GROUND_DETAIL_PATH, GROUND_DETAIL_TILE_M, GROUND_DETAIL_TURN, groundDetailUrl, groundGrain } from '../groundDetail';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

describe('groundGrain (ground-photo)', () => {
  it('leaves the colour alone where the detail is its mean (a far mip)', () => {
    expect(groundGrain(0.5, 0.5)).toBe(1);
  });

  it('brightens and darkens symmetrically about the mean, by the gain', () => {
    fc.assert(fc.property(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), (a, b, gain) => {
      const up = groundGrain(a, b, gain) - 1;
      const down = groundGrain(1 - a, 1 - b, gain) - 1;
      expect(up + down).toBeCloseTo(0, 9);
      expect(Math.abs(up)).toBeLessThanOrEqual(gain + 1e-9);
    }));
  });

  it('samples two scales that never repeat together over a course, the coarse one turned', () => {
    const [fine, coarse] = GROUND_DETAIL_TILE_M;
    expect(coarse / fine).not.toBeCloseTo(Math.round(coarse / fine), 1);
    expect((GROUND_DETAIL_TURN / (Math.PI / 2)) % 1).toBeGreaterThan(0.1);
  });

  it('ships the detail map, a 512 px PNG', () => {
    const png = fs.readFileSync(path.join(ROOT, 'public', GROUND_DETAIL_PATH));
    expect(png.subarray(1, 4).toString('ascii')).toBe('PNG');
    expect(png.readUInt32BE(16)).toBe(512);
    expect(png.readUInt32BE(20)).toBe(512);
  });
});

describe('groundDetailUrl', () => {
  it('is the map in public/, under the base', () => {
    expect(groundDetailUrl().endsWith(`/${GROUND_DETAIL_PATH}`)).toBe(true);
  });
});
