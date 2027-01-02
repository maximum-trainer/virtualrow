/**
 * #973 AC2 — the `pickSceneryLod` plan-layer function.
 *
 * Property-tested with fast-check: monotone in distance, tier-bounded,
 * idempotent, and the two explicit threshold laws (`distanceM ≥ 120` →
 * `'lod1'`; HQ only inside 40 m on high / extra-high).
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import type { PerformanceMode } from '../../../scene/constants';
import {
  hasLod1Rung,
  pickSceneryLod,
  lod1MetresBySize,
  lodBySizeInput,
  PARKED_CAR_LOD1_METRES,
  parkedCarLodInput,
  SCENERY_LOD0_HQ_METRES,
  SCENERY_LOD1_METRES,
  TERRACE_ASSET_DIR,
  type SceneryLodRung,
} from '../sceneryLod';

const TIERS: PerformanceMode[] = ['basic', 'low', 'medium', 'high', 'extra-high'];
const RUNGS: SceneryLodRung[] = ['lod0_hq', 'lod0', 'lod1'];

const tierArb = fc.constantFrom(...TIERS);
const distanceArb = fc.double({ min: 0, max: 1000, noNaN: true });
const rungsArb = fc
  .subarray(RUNGS)
  .filter((xs) => xs.includes('lod0'))
  .map((xs) => new Set<SceneryLodRung>(xs));
const rank = (r: SceneryLodRung): number => (r === 'lod1' ? 0 : r === 'lod0' ? 1 : 2);

describe('#973 pickSceneryLod', () => {
  it('returns lod1 when distance ≥ 120 and lod1 is loaded', () => {
    fc.assert(
      fc.property(fc.double({ min: SCENERY_LOD1_METRES, max: 1000, noNaN: true }), tierArb, (d, t) => {
        const rungs = new Set<SceneryLodRung>(['lod0', 'lod1']);
        expect(pickSceneryLod(d, t, rungs)).toBe('lod1');
      }),
    );
  });

  it('returns lod0 past 120 m when lod1 is missing', () => {
    fc.assert(
      fc.property(fc.double({ min: SCENERY_LOD1_METRES, max: 1000, noNaN: true }), tierArb, (d, t) => {
        const rungs = new Set<SceneryLodRung>(['lod0']);
        expect(pickSceneryLod(d, t, rungs)).toBe('lod0');
      }),
    );
  });

  it('returns lod0_hq only when tier is high or extra-high AND distance < 40 AND HQ is loaded', () => {
    fc.assert(
      fc.property(distanceArb, tierArb, rungsArb, (d, t, rungs) => {
        const result = pickSceneryLod(d, t, rungs);
        if (result === 'lod0_hq') {
          expect(['high', 'extra-high']).toContain(t);
          expect(d).toBeLessThan(SCENERY_LOD0_HQ_METRES);
          expect(rungs.has('lod0_hq')).toBe(true);
        }
      }),
    );
  });

  it('picks HQ inside 40 m on high and extra-high when it is loaded', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: SCENERY_LOD0_HQ_METRES - 0.001, noNaN: true }),
        fc.constantFrom<PerformanceMode>('high', 'extra-high'),
        (d, t) => {
          const rungs = new Set<SceneryLodRung>(['lod0_hq', 'lod0', 'lod1']);
          expect(pickSceneryLod(d, t, rungs)).toBe('lod0_hq');
        },
      ),
    );
  });

  it('never picks HQ on basic / low / medium', () => {
    fc.assert(
      fc.property(distanceArb, fc.constantFrom<PerformanceMode>('basic', 'low', 'medium'), rungsArb, (d, t, rungs) => {
        expect(pickSceneryLod(d, t, rungs)).not.toBe('lod0_hq');
      }),
    );
  });

  it('is monotone in distance at a fixed tier and rung set', () => {
    // Nearer never picks a lower rung (hq > lod0 > lod1 by detail).
    fc.assert(
      fc.property(fc.double({ min: 0, max: 400, noNaN: true }), fc.double({ min: 0, max: 400, noNaN: true }), tierArb, rungsArb, (a, b, t, rungs) => {
        const [near, far] = a <= b ? [a, b] : [b, a];
        expect(rank(pickSceneryLod(near, t, rungs))).toBeGreaterThanOrEqual(rank(pickSceneryLod(far, t, rungs)));
      }),
    );
  });

  it('is idempotent in (distanceM, tier, availableRungs)', () => {
    fc.assert(
      fc.property(distanceArb, tierArb, rungsArb, (d, t, rungs) => {
        expect(pickSceneryLod(d, t, rungs)).toBe(pickSceneryLod(d, t, rungs));
      }),
    );
  });

  it('falls back to lod0 when neither threshold triggers', () => {
    fc.assert(
      fc.property(
        fc.double({ min: SCENERY_LOD0_HQ_METRES, max: SCENERY_LOD1_METRES - 0.001, noNaN: true }),
        tierArb,
        rungsArb,
        (d, t, rungs) => {
          expect(pickSceneryLod(d, t, rungs)).toBe('lod0');
        },
      ),
    );
  });
});

describe('sceneryLodReachFor (#1358)', () => {
  it('measures the Weeks Footbridge LOD split from its centre', async () => {
    const { sceneryLodReachFor } = await import('../sceneryLod');
    expect(sceneryLodReachFor('r-142-weeks-footbridge')).toBe(0);
    expect(sceneryLodReachFor('r-166-weeks-footbridge')).toBe(0);
  });

  it('leaves every other model on its bounding radius', async () => {
    const { sceneryLodReachFor } = await import('../sceneryLod');
    expect(sceneryLodReachFor('c01-bridge-stone-arch')).toBeUndefined();
    expect(sceneryLodReachFor('e01-london-plane')).toBeUndefined();
  });
});

// `lod-by-size` — LOD1 at the distance where a model covers the screen an
// oak-sized crown does at 120 m: nearer for a shrub, never inside the HQ rung.
describe('lod1MetresBySize', () => {
  it('keeps 120 m for an oak-sized crown and brings a shrub in', () => {
    expect(lod1MetresBySize(8.6)).toBe(SCENERY_LOD1_METRES);
    expect(lod1MetresBySize(3.4)).toBeCloseTo(48, 0);
  });

  it('law: monotone in the radius, within [45, 120]', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 50, noNaN: true }), fc.double({ min: 0, max: 50, noNaN: true }), (a, b) => {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        expect(lod1MetresBySize(lo)).toBeLessThanOrEqual(lod1MetresBySize(hi));
        expect(lod1MetresBySize(a)).toBeGreaterThanOrEqual(45);
        expect(lod1MetresBySize(a)).toBeLessThanOrEqual(SCENERY_LOD1_METRES);
      }),
    );
  });
});

describe('lodBySizeInput', () => {
  it('shrinks the cull cells with a nearer switch, and leaves an oak alone', () => {
    expect(lodBySizeInput(8.6)).toEqual({ lod1Metres: SCENERY_LOD1_METRES });
    expect(lodBySizeInput(3.4)).toEqual({ lod1Metres: 48, cullCellMetres: 16 });
  });
});

describe('parkedCarLodInput', () => {
  it('hands a parked car to its light form nearer than a tree, below high only', () => {
    expect(parkedCarLodInput('s01-car-hatch-silver', 'medium')).toEqual({ lod1Metres: PARKED_CAR_LOD1_METRES, cullCellMetres: 13 });
    expect(parkedCarLodInput('s07-van-white', 'low')).toEqual({ lod1Metres: PARKED_CAR_LOD1_METRES, cullCellMetres: 13 });
    for (const tier of ['high', 'extra-high', 'ultra']) expect(parkedCarLodInput('s01-car-hatch-silver', tier)).toEqual({});
  });

  it('leaves everything that is no car alone', () => {
    for (const id of ['s08-fingerpost', 's21-lamp-mast', 'e01-oak', 'd-osm-house-small']) expect(parkedCarLodInput(id, 'medium')).toEqual({});
  });
});

describe('hasLod1Rung (`osm-lod1`)', () => {
  it('a row in its folder fetches its LOD1 though its kit building lists none', () => {
    expect(hasLod1Rung(false, TERRACE_ASSET_DIR, true)).toBe(true);
    expect(hasLod1Rung(true, TERRACE_ASSET_DIR, true)).toBe(true);
  });

  it('any other model fetches one only where its manifest entry lists one', () => {
    fc.assert(
      fc.property(fc.boolean(), fc.constantFrom('scenery/tier-d-osm', 'buildings/facades', 'scenery/tier-e'), fc.boolean(), (listed, dir, row) => {
        expect(hasLod1Rung(listed, dir, row)).toBe(listed);
      }),
    );
  });
});
