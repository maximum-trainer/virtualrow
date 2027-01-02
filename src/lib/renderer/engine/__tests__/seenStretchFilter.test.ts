import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mat4, type Mat4 } from '../../math/mat4';
import type { SceneryInstance } from '../../passes/sceneryMesh';
import { seenAtStretch, stretchAt, type StretchRun } from '../../../scenery/seenStretches';
import { createSeenStretchFilter } from '../seenStretchFilter';

const course = { stretchM: 100, courseM: 2_000 };
const at = (x: number): Mat4 => {
  const m = mat4();
  m[12] = x;
  return m;
};

describe('the seen-stretches filter', () => {
  const near: StretchRun[] = [[2, 2]];
  const far: StretchRun[] = [[15, 1]];
  const a = at(1);
  const b = at(2);
  const tree = at(3);
  const mats = new Map<string, Mat4[]>([['d-osm-house-small', [a, b]], ['e01-london-plane', [tree]]]);
  const runs = new Map<Mat4, readonly StretchRun[]>([[a, near], [b, far]]);

  it('draws everything until the boat is placed, then only what its stretch sees', () => {
    const seen = createSeenStretchFilter(course, runs, mats);
    const houses = mats.get('d-osm-house-small')!;
    expect(seen.filter('d-osm-house-small', houses)).toEqual([a, b]);
    expect(seen.step(0.2, false)).toEqual(['d-osm-house-small']);
    expect(seen.filter('d-osm-house-small', houses)).toEqual([a]);
    expect(seen.filter('e01-london-plane', [tree])).toEqual([tree]);
  });

  it('names a model again only when its drawn set changes, forwards or backwards', () => {
    const seen = createSeenStretchFilter(course, runs, mats);
    seen.step(0.2, false);
    expect(seen.step(0.21, false)).toEqual([]);
    expect(seen.step(0.6, false)).toEqual(['d-osm-house-small']);
    expect(seen.filter('d-osm-house-small', [a, b])).toEqual([]);
    expect(seen.step(0.76, false)).toEqual(['d-osm-house-small']);
    expect(seen.filter('d-osm-house-small', [a, b])).toEqual([b]);
    // Rowed back (or a loop's seam): the near house returns.
    expect(seen.step(0.1, false)).toEqual(['d-osm-house-small']);
    expect(seen.filter('d-osm-house-small', [a, b])).toEqual([a]);
  });

  it('keeps the styled instances it draws, matched by their model matrix', () => {
    const seen = createSeenStretchFilter(course, runs, mats);
    seen.step(0.2, false);
    const styled: SceneryInstance[] = [{ model: a, tint: [1, 0, 0, -0.2] }, { model: b, tint: [0, 1, 0, -0.2] }];
    expect(seen.filter('d-osm-house-small', styled)).toEqual([styled[0]]);
  });

  it('law: whatever way the boat came, it draws at p exactly the instances seen from p\'s stretch or one next to it', () => {
    const run = fc.tuple(fc.integer({ min: 0, max: 19 }), fc.integer({ min: 1, max: 4 })).map(([first, count]): StretchRun => [first, Math.min(count, 20 - first)]);
    fc.assert(
      fc.property(fc.array(fc.array(run, { maxLength: 3 }), { minLength: 1, maxLength: 6 }), fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 1, maxLength: 8 }), fc.boolean(), (perInstance, path, loop) => {
        const instanceMats = perInstance.map((_, i) => at(i));
        const seen = createSeenStretchFilter(course, new Map(instanceMats.map((m, i) => [m, perInstance[i]!])), new Map([['m', instanceMats]]));
        for (const p of path) {
          seen.step(p, loop);
          const expected = instanceMats.filter((_, i) => seenAtStretch(perInstance[i]!, stretchAt(p, course), course, loop));
          expect(seen.filter('m', instanceMats)).toEqual(expected);
        }
      }),
    );
  });
});
