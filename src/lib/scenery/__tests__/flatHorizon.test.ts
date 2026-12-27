import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { FLAT_HORIZON_MODEL, FLAT_RELIEF_MAX_M, FLAT_RING_HEIGHT, HILL_SILHOUETTES, isFlatLand, routeForFlatHorizon } from '../flatHorizon';
import { FALLBACK_FAR_ROW_MODELS, SILHOUETTE_CATALOGUE } from '../distantSilhouettes';
import type { EngineRoute } from '../../ui/sceneryRoute';

const inst = (x: number) => ({ position: [x, 0, 0] as [number, number, number], rotationY: 0, scale: 2 });
const route = (relief: number | null | undefined, ringRidgesInvented = true): EngineRoute => ({
  pools: [],
  ringRidgesInvented,
  ...(relief === undefined ? {} : { horizonReliefM: relief }),
  sceneryGlbs: [
    { id: 'f46-hill-ridge-far@far', instances: [inst(1)] },
    { id: 'f10-ridge-rolling-meadow@mid', instances: [inst(2)] },
    { id: 'f45-treeline-strip@mid', instances: [inst(3)] },
    { id: 'f47-skyline-strip@mid', instances: [inst(4)] },
    { id: 'f46-hill-ridge-far', instances: [inst(5)] },
  ],
});

describe('flat-horizon: tree lines, not hills, on land known to be flat', () => {
  it('covers every hill the distant rows can draw', () => {
    const hills = [...SILHOUETTE_CATALOGUE.wooded, ...SILHOUETTE_CATALOGUE.open, ...SILHOUETTE_CATALOGUE.built, ...SILHOUETTE_CATALOGUE.coast, ...FALLBACK_FAR_ROW_MODELS]
      .filter((id) => /^f1[0-2]-|^f46-/.test(id));
    for (const id of hills) expect(HILL_SILHOUETTES.has(id)).toBe(true);
  });

  it('swaps the rows\' hills for tree lines, merging with tree lines already there; skylines and near landforms stay', () => {
    const out = routeForFlatHorizon(route(4), true)!;
    const ids = out.sceneryGlbs!.map((g) => g.id).sort();
    expect(ids).toEqual(['f45-treeline-strip@far', 'f45-treeline-strip@mid', 'f46-hill-ridge-far', 'f47-skyline-strip@mid']);
    expect(out.sceneryGlbs!.find((g) => g.id === `${FLAT_HORIZON_MODEL}@mid`)!.instances.map((i) => i.position[0]).sort()).toEqual([2, 3]);
    // The same route gives back the same object.
    expect(routeForFlatHorizon(route(4), true)).not.toBe(out);
    const r = route(4);
    expect(routeForFlatHorizon(r, true)).toBe(routeForFlatHorizon(r, true));
  });

  it('leaves the route as it is when off, without relief data, or with real relief', () => {
    for (const r of [route(4)]) expect(routeForFlatHorizon(r, false)).toBe(r);
    for (const relief of [null, undefined, FLAT_RELIEF_MAX_M, 300]) {
      const r = route(relief);
      expect(routeForFlatHorizon(r, true)).toBe(r);
    }
    expect(routeForFlatHorizon(null, true)).toBeNull();
  });

  it('keeps every instance: as many placed after as before', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: FLAT_RELIEF_MAX_M, maxExcluded: true, noNaN: true }), (relief) => {
        expect(isFlatLand(relief)).toBe(true);
        const before = route(relief);
        const count = (x: EngineRoute) => x.sceneryGlbs!.reduce((n, g) => n + g.instances.length, 0);
        expect(count(routeForFlatHorizon(before, true)!)).toBe(count(before));
      }),
    );
  });
});

describe('flat-horizon: the backdrop ring\'s invented ridges lie low', () => {
  it('keeps each ring ridge where it is, at a quarter of its height', () => {
    const out = routeForFlatHorizon(route(4), true)!;
    const ring = out.sceneryGlbs!.find((g) => g.id === 'f46-hill-ridge-far')!;
    expect(ring.instances).toEqual([{ ...inst(5), scaleY: 2 * FLAT_RING_HEIGHT }]);
  });

  it('leaves a ridge the elevation data placed alone', () => {
    const out = routeForFlatHorizon(route(4, false), true)!;
    expect(out.sceneryGlbs!.find((g) => g.id === 'f46-hill-ridge-far')!.instances).toEqual([inst(5)]);
  });
});
