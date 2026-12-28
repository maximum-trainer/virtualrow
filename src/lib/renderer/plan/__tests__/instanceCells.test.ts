import { describe, it, expect } from 'vitest';
import { buildCellLayout, frustumPlanes, visibleRuns } from '../instanceCells';
import { mat4 } from '../../math/mat4';

// #727 FR4 — visibleRuns can take only the cells beyond a distance, the far
// side of an LOD split, and the near side is the complement.

/** A camera at the origin looking down -z, 60° fov, 0.1..2000 m. */
const lookingNorth = () => {
  const vp = mat4();
  const f = 1 / Math.tan(Math.PI / 6);
  vp[0] = f; vp[5] = f; vp[10] = 2000 / (0.1 - 2000); vp[11] = -1; vp[14] = (2000 * 0.1) / (0.1 - 2000);
  return vp;
};

describe('visibleRuns near and far of a distance (#727 FR4)', () => {
  const layout = buildCellLayout(
    new Float32Array([0, 0, -50, 0, 0, -400, 0, 0, -900]),
    new Float32Array([1, 1, 1]),
    120,
  );
  const planes = frustumPlanes(lookingNorth(), new Float32Array(24));
  const zOf = (runs: Uint32Array, n: number) => {
    const out: number[] = [];
    for (let r = 0; r < n; r += 1) {
      for (let k = 0; k < runs[r * 2 + 1]!; k += 1) out.push([-50, -400, -900][layout.order[runs[r * 2]! + k]!]!);
    }
    return out.sort((a, b) => a - b);
  };

  it('splits the cells in view into those within 120 m and those beyond', () => {
    const near = new Uint32Array(6);
    const far = new Uint32Array(6);
    const n = visibleRuns(layout, planes, near, { x: 0, z: 0, maxDistance: 120 });
    const f = visibleRuns(layout, planes, far, { x: 0, z: 0, maxDistance: 0, minDistance: 120 });
    expect(zOf(near, n)).toEqual([-50]);
    expect(zOf(far, f)).toEqual([-900, -400]);
  });

  it('still honours a draw distance on the far side', () => {
    const far = new Uint32Array(6);
    const f = visibleRuns(layout, planes, far, { x: 0, z: 0, maxDistance: 500, minDistance: 120 });
    expect(zOf(far, f)).toEqual([-400]);
  });
});

// #1184 FR1 — the far tree rung dithers in per pixel over the band where the
// near rung dithers out. A cell whose box starts before the band but reaches
// into it holds trees the near rung is fading: the far rung must draw it, or
// those trees thin to a screen door (seen on chase-bank-golden, 2026-12-22).
describe('visibleRuns for a fade band measured from the far side of each cell', () => {
  // One 200 m cell holding a tree at 300 m and one at 380 m.
  const layout = buildCellLayout(new Float32Array([0, 0, -300, 0, 0, -380]), new Float32Array([1, 1]), 200);
  const planes = frustumPlanes(lookingNorth(), new Float32Array(24));

  it('keeps a cell that starts before the band but reaches into it', () => {
    const runs = new Uint32Array(4);
    expect(visibleRuns(layout, planes, runs, { x: 0, z: 0, maxDistance: 400, minDistance: 320 })).toBe(0);
    expect(visibleRuns(layout, planes, runs, { x: 0, z: 0, maxDistance: 400, minDistance: 320, minFromFarthest: true })).toBe(1);
  });

  it('still drops a cell wholly nearer than the band', () => {
    const near = buildCellLayout(new Float32Array([0, 0, -100, 0, 0, -150]), new Float32Array([1, 1]), 200);
    expect(visibleRuns(near, planes, new Uint32Array(4), { x: 0, z: 0, maxDistance: 400, minDistance: 320, minFromFarthest: true })).toBe(0);
  });
});

// #1358 — a 110 m bridge has a 55 m bounding radius, so its cell box reaches
// 55 m towards the eye and the 120 m LOD split landed ~190 m from the bridge.
// An LOD reach measures the split from a smaller box round the pivots.
describe('visibleRuns LOD split with an LOD reach (#1358)', () => {
  const positions = new Float32Array([0, 0, -150]);
  const planes = frustumPlanes(lookingNorth(), new Float32Array(24));

  it('without one, a 55 m radius pulls the instance into the near side at 150 m', () => {
    const layout = buildCellLayout(positions, new Float32Array([55]), 120);
    const runs = new Uint32Array(2);
    expect(visibleRuns(layout, planes, runs, { x: 0, z: 0, maxDistance: 120, lodBox: true })).toBe(1);
  });

  it('with reach 0, the split measures from the pivot: far side at 150 m', () => {
    const layout = buildCellLayout(positions, new Float32Array([55]), 120, new Float32Array([0]));
    const near = new Uint32Array(2);
    const far = new Uint32Array(2);
    expect(visibleRuns(layout, planes, near, { x: 0, z: 0, maxDistance: 120, lodBox: true })).toBe(0);
    expect(visibleRuns(layout, planes, far, { x: 0, z: 0, maxDistance: 0, minDistance: 120, lodBox: true })).toBe(1);
  });

  it('keeps the grown box for frustum and plain draw-distance tests', () => {
    const layout = buildCellLayout(positions, new Float32Array([55]), 120, new Float32Array([0]));
    expect(layout.cells[0]?.min[2]).toBe(-205);
    expect(layout.cells[0]?.lodMin?.[2]).toBe(-150);
    const runs = new Uint32Array(2);
    expect(visibleRuns(layout, planes, runs, { x: 0, z: 0, maxDistance: 120 })).toBe(1);
  });

  it('near and far sides stay complementary at every distance', () => {
    for (let z = -60; z >= -400; z -= 7) {
      const layout = buildCellLayout(new Float32Array([0, 0, z]), new Float32Array([55]), 120, new Float32Array([0]));
      const a = visibleRuns(layout, planes, new Uint32Array(2), { x: 0, z: 0, maxDistance: 120, lodBox: true });
      const b = visibleRuns(layout, planes, new Uint32Array(2), { x: 0, z: 0, maxDistance: 0, minDistance: 120, lodBox: true });
      expect(a + b).toBe(1);
    }
  });
});
