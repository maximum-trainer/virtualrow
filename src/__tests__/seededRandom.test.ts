import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  hashRouteId,
  seededByRoute,
  seededRandom,
} from '../lib/scenery/seededRandom';

describe('seededRandom', () => {
  it('is idempotent and bounded in [0, 1)', () => {
    fc.assert(
      fc.property(fc.double({ min: -1e6, max: 1e6, noNaN: true }), (s) => {
        const a = seededRandom(s);
        const b = seededRandom(s);
        expect(a).toBe(b);
        expect(a).toBeGreaterThanOrEqual(0);
        expect(a).toBeLessThan(1);
      }),
    );
  });
});

describe('hashRouteId (#965 FR4)', () => {
  it('returns 1 for a null, undefined or empty routeId', () => {
    expect(hashRouteId(null)).toBe(1);
    expect(hashRouteId(undefined)).toBe(1);
    expect(hashRouteId('')).toBe(1);
  });

  it('is idempotent and stays a non-zero uint32', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 64 }), (s) => {
        const a = hashRouteId(s);
        const b = hashRouteId(s);
        expect(a).toBe(b);
        expect(a).toBeGreaterThanOrEqual(1);
        expect(a).toBeLessThanOrEqual(0xffffffff);
        expect(Number.isInteger(a)).toBe(true);
      }),
    );
  });

  it('differs between different route ids most of the time', () => {
    const ids = ['boston', 'loch-ness', 'stonehaven', 'henley', 'willowbrook'];
    const seeds = new Set(ids.map(hashRouteId));
    expect(seeds.size).toBe(ids.length);
  });
});

describe('seededByRoute (#965 FR4)', () => {
  it('is idempotent in (routeId, i, j, salt) and bounded in [0, 1)', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 32 }),
        fc.integer({ min: -1000, max: 1000 }),
        fc.integer({ min: -1000, max: 1000 }),
        fc.integer({ min: 0, max: 10 }),
        (routeId, i, j, salt) => {
          const a = seededByRoute(routeId, i, j, salt);
          const b = seededByRoute(routeId, i, j, salt);
          expect(a).toBe(b);
          expect(a).toBeGreaterThanOrEqual(0);
          expect(a).toBeLessThan(1);
        },
      ),
    );
  });

  it('gives different sequences for different routeIds', () => {
    const cellsA: number[] = [];
    const cellsB: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      cellsA.push(seededByRoute('route-a', i, i, 1));
      cellsB.push(seededByRoute('route-b', i, i, 1));
    }
    const diff = cellsA.filter((v, k) => v !== cellsB[k]).length;
    expect(diff).toBeGreaterThan(15);
  });
});
