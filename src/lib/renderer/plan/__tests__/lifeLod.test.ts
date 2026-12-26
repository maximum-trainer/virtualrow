import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { LIFE_ASSET_DIR, LIFE_LOD1_METRES, lod1Wanted, splitByDistance } from '../lifeLod';
import { LOD1_NEAREST_METRES } from '../sceneryLod';
import { sceneryAssetDirFor } from '../../engine/sceneryFolder';

// `life-lod` — the bank's figures and the birds are placed every frame, past
// the static cull grid that picks a kit model's LOD1, so they drew their full
// model at any distance (a figure ~7,700 triangles; tri5: 7-10 % of the
// kit's triangles on the phone). Their instances split by distance instead.
const at = (x: number, z: number): Float32Array => {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  m[12] = x;
  m[14] = z;
  return m;
};

describe('splitByDistance', () => {
  it('switches where small kit models take their LOD1', () => {
    expect(LIFE_LOD1_METRES).toBe(LOD1_NEAREST_METRES);
  });

  it('puts an instance past the distance on the far list, by its ground distance', () => {
    const near: Float32Array[] = [];
    const far: Float32Array[] = [];
    const a = at(10, 0);
    const b = at(30, 40); // 50 m
    const c = at(0, -44);
    splitByDistance([a, b, c], 0, 0, 45, near, far);
    expect(near).toEqual([a, c]);
    expect(far).toEqual([b]);
  });

  it('keeps every instance, each once, and empties the lists it is given', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.float({ min: -500, max: 500, noNaN: true }), fc.float({ min: -500, max: 500, noNaN: true }))), (pts) => {
        const mats = pts.map(([x, z]) => at(x, z));
        const near = [at(1, 1)];
        const far = [at(2, 2)];
        splitByDistance(mats, 5, -5, 45, near, far);
        expect(near.length + far.length).toBe(mats.length);
        for (const m of near) expect(Math.hypot(m[12]! - 5, m[14]! + 5)).toBeLessThanOrEqual(45);
        for (const m of far) expect(Math.hypot(m[12]! - 5, m[14]! + 5)).toBeGreaterThan(45);
      }),
    );
  });
});

// A listed LOD1 is fetched for every model; the figures and birds (tier-w,
// all drawn by sceneLife) only ever draw theirs with `life-lod` on, so
// without it they were requests for nothing at the start (#1221 fetch cap).
describe('lod1Wanted', () => {
  it('fetches a tier-w LOD1 only with life-lod on', () => {
    expect(lod1Wanted(LIFE_ASSET_DIR, false)).toBe(false);
    expect(lod1Wanted(LIFE_ASSET_DIR, true)).toBe(true);
  });

  it('is the folder the loader serves the figures and birds from', () => {
    for (const id of ['w01-mallard-duck', 'w07-figure-arm', 'w10-bicycle']) {
      expect(sceneryAssetDirFor(id, false, new Set(), false, false, false, false, false, false, false)).toBe(LIFE_ASSET_DIR);
    }
  });

  it('leaves every other kit folder as it was', () => {
    for (const dir of ['scenery/tier-e', 'scenery/tier-d-osm', 'buildings/facades', 'boat']) {
      expect(lod1Wanted(dir, false)).toBe(true);
      expect(lod1Wanted(dir, true)).toBe(true);
    }
  });
});
