import { describe, expect, it } from 'vitest';
import type { ScenePoint } from '../../adapters/landscapeService';
import { brokenRockInstances, cliffFaceInstances } from '../cliffs';
import { finish } from '../terrainField';
import { ROCKY_SHORE_SLOPE, shoreRocks } from '../shoreRocks';

/** Water where x < 0, the shore along x = 0, drawn in either direction. */
const line: ScenePoint[] = [[0, 0], [0, -900]];
const rocks = (slope: number | null, shore = line) => finish(shoreRocks({ shores: [shore], waterAt: (x) => x, slopeAt: () => slope }));

describe('shoreRocks', () => {
  it('stands low rock along a steep shore, its front to the water and none of it in it', () => {
    for (const shore of [line, [...line].reverse()]) {
      const faces = rocks(0.6, shore);
      expect(faces.length).toBeGreaterThan(15);
      expect(faces.length).toBeLessThan(60);
      for (const f of faces) {
        expect(f.x - f.depth / 2).toBeGreaterThan(0);
        // The model's front is -Z, turned to -X here.
        expect(-Math.sin(f.yaw)).toBeCloseTo(-1);
        expect(f.top).toBeLessThan(5);
      }
    }
  });

  it('is loose blocks, not a cliff squashed to a metre or two', () => {
    const faces = rocks(0.6);
    expect(cliffFaceInstances(faces)).toEqual([]);
    const blocks = brokenRockInstances(faces, () => 0);
    expect(blocks).toHaveLength(faces.length);
    for (const b of blocks) expect(b.scaleY / b.scaleXZ[1]).toBeLessThan(1.8);
  });

  it('leaves gentle shores alone', () => {
    expect(rocks(null)).toEqual([]);
    expect(rocks(ROCKY_SHORE_SLOPE - 0.01)).toEqual([]);
  });

  it('is the same on every ride', () => {
    expect(rocks(0.5)).toEqual(rocks(0.5));
  });

  it('keeps off a spit with water on both sides', () => {
    expect(finish(shoreRocks({ shores: [line], waterAt: (x) => Math.min(x, 2 - x), slopeAt: () => 1 }))).toEqual([]);
  });
});
