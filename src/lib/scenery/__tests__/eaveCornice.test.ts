import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { CORNICE, EAVE_CORNICE_WGSL, corniceStyleOf, eaveCornice } from '../eaveCornice';

// `eave-cornices`: an old town's walls end in a cornice under the eaves —
// a projecting stone band with its shadow under it, often a frieze below.
// The kit's walls ran plain into the roof (reports/gfx/rcb1-prague).
describe('eaveCornice', () => {
  const seeds = Array.from({ length: 200 }, (_, i) => -1 + i / 100);
  const dressed = seeds.filter((s) => corniceStyleOf(s) > 0);

  it('gives about half the buildings a cornice', () => {
    expect(dressed.length).toBeGreaterThan(70);
    expect(dressed.length).toBeLessThan(140);
  });

  it('draws stone just under the eave, its shadow beneath, and plain wall further down', () => {
    for (const seed of dressed.slice(0, 20)) {
      const top = eaveCornice(0.1, 0.005, seed);
      expect(top.stone).toBeCloseTo(1, 3);
      expect(top.shadow).toBe(0);
      const h = CORNICE.heightM[0];
      let shade = 0;
      for (let d = h - 0.02; d < CORNICE.heightM[1] + 0.1; d += 0.01) shade = Math.max(shade, eaveCornice(d, 0.005, seed).shadow);
      expect(shade).toBeGreaterThan(0.9);
      const low = eaveCornice(3, 0.005, seed);
      expect(low.stone + low.shadow + low.frieze).toBe(0);
    }
  });

  it('draws nothing above the eave (a gable) or on a bare building', () => {
    expect(eaveCornice(-0.5, 0.005, dressed[0]!)).toEqual({ stone: 0, shadow: 0, frieze: 0 });
    const bare = seeds.find((s) => corniceStyleOf(s) === 0)!;
    expect(eaveCornice(0.1, 0.005, bare)).toEqual({ stone: 0, shadow: 0, frieze: 0 });
  });

  it('puts a frieze under the cornice on some buildings only', () => {
    const withFrieze = dressed.filter((s) => corniceStyleOf(s) === 2).length;
    expect(withFrieze).toBeGreaterThan(10);
    expect(withFrieze).toBeLessThan(dressed.length - 10);
  });

  it('stays within [0, 1] and fades its lines out once a pixel spans them', () => {
    fc.assert(
      fc.property(fc.double({ min: -5, max: 30, noNaN: true }), fc.double({ min: 0.001, max: 20, noNaN: true }), fc.double({ min: -1, max: 1, noNaN: true }), (d, fp, seed) => {
        const c = eaveCornice(d, fp, seed);
        for (const k of [c.stone, c.shadow, c.frieze]) {
          expect(k).toBeGreaterThanOrEqual(0);
          expect(k).toBeLessThanOrEqual(1);
        }
      }),
    );
    for (const seed of dressed.slice(0, 10)) expect(eaveCornice(0.6, 3, seed).shadow).toBeLessThan(0.15);
  });

  it('defines what the scenery shader calls', () => {
    expect(EAVE_CORNICE_WGSL).toContain('fn eaveCornice(');
  });
});
