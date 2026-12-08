/**
 * Bank trees outside mapped woods: not one belt at one distance, and not one
 * size. The floor's fill trees come forward in groves, and a bank tree may be
 * a sapling or an old giant as well as a mature tree.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { Coordinate, WaterRoute } from '../lib/types/index';
import { toEngineRoute } from '../lib/ui/sceneryRoute';
import { ASSET_SCALE, BANK_TREE_SCALE_MAX, BANK_TREE_SCALE_MIN, bankTreeScale } from '../lib/scenery/sceneryPlacement';
import {
  FILL_GROVE_CELL_M,
  FILL_TREE_MIN_OFFSET_M,
  fillTreeBand,
} from '../lib/scenery/densityFloor';

describe('bankTreeScale', () => {
  it('stays inside its range and grows with its draw', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 0.999999, noNaN: true }), fc.double({ min: 0, max: 0.999999, noNaN: true }), (a, b) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        expect(bankTreeScale(lo)).toBeGreaterThanOrEqual(BANK_TREE_SCALE_MIN);
        expect(bankTreeScale(hi)).toBeLessThanOrEqual(BANK_TREE_SCALE_MAX);
        expect(bankTreeScale(lo)).toBeLessThanOrEqual(bankTreeScale(hi) + 1e-12);
      }),
    );
  });

  it('spans saplings to giants, three times apart, with most trees mature', () => {
    expect(BANK_TREE_SCALE_MAX / BANK_TREE_SCALE_MIN).toBeGreaterThanOrEqual(3);
    const draws = Array.from({ length: 1000 }, (_, i) => bankTreeScale((i + 0.5) / 1000));
    const mature = draws.filter((s) => s >= 0.8 && s <= 1.25).length;
    expect(mature).toBeGreaterThan(550);
    expect(draws.filter((s) => s < 0.8).length).toBeGreaterThan(150);
    expect(draws.filter((s) => s > 1.25).length).toBeGreaterThan(100);
  });
});

describe('fillTreeBand', () => {
  it('brings some stretches of bank forward as groves and keeps the rest back', () => {
    let groves = 0;
    const cells = 400;
    for (let cell = 0; cell < cells; cell += 1) {
      const band = fillTreeBand('route', 'left', (cell + 0.5) * FILL_GROVE_CELL_M);
      if (band.maxOffset === undefined) {
        expect(band.minOffset).toBe(FILL_TREE_MIN_OFFSET_M);
        continue;
      }
      groves += 1;
      expect(band.minOffset).toBeLessThan(FILL_TREE_MIN_OFFSET_M);
      expect(band.maxOffset - band.minOffset).toBeGreaterThanOrEqual(30);
      expect(band.maxOffset - band.minOffset).toBeLessThanOrEqual(45);
    }
    expect(groves / cells).toBeGreaterThan(0.35);
    expect(groves / cells).toBeLessThan(0.6);
  });

  it('gives one stretch of one bank one answer, whatever the ride', () => {
    expect(fillTreeBand('route', 'left', 130)).toEqual(fillTreeBand('route', 'left', 131));
    expect(fillTreeBand('route', 'left', 130)).toEqual(fillTreeBand('route', 'left', 130));
  });
});

describe('a straight two-kilometre course', () => {
  const coordinates: Coordinate[] = Array.from({ length: 91 }, (_, i) => ({ lat: 51.5 + i * 0.0002, lng: -0.6 }));
  const route = {
    id: 'straight', name: 'Straight', description: '', distance: 2, difficulty: 'easy', location: '',
    coordinates, elevationGain: 0, estimatedTime: 20, tags: [], createdAt: new Date(0),
  } as unknown as WaterRoute;
  const trees = (tier: 'medium' | 'high' | 'extra-high') =>
    (toEngineRoute(route, null, tier)?.sceneryGlbs ?? [])
      .filter((g) => /^e\d\d-/.test(g.id))
      .flatMap((g) => g.instances.map((i) => ({ offset: Math.abs(i.position[0]), scale: i.scale / ASSET_SCALE })));

  it.each(['medium', 'high', 'extra-high'] as const)('on %s, a third of the trees stand in front of the back belt', (tier) => {
    const all = trees(tier);
    expect(all.length).toBeGreaterThan(40);
    const forward = all.filter((t) => t.offset < FILL_TREE_MIN_OFFSET_M).length;
    expect(forward / all.length).toBeGreaterThan(0.33);
  }, 30_000);

  it('plants small and large trees among the mature ones', () => {
    const scales = trees('extra-high').map((t) => t.scale);
    expect(Math.min(...scales)).toBeLessThan(0.65);
    expect(Math.max(...scales)).toBeGreaterThan(1.4);
  }, 30_000);
});
