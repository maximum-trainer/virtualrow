import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { BANDS, STOREY_BANDS_WGSL, storeyBands, bandStyleOf, storeyHeight } from '../storeyBands';

// `storey-bands`: masonry fronts mark their floors with string courses and
// stand on a plinth. The kit's windows sit on storeys of about 3.1 m from the
// wall's foot (`round(height / 3.1)` storeys); the bands go on those lines.
describe('storeyBands', () => {
  const seeds = Array.from({ length: 200 }, (_, i) => -1 + i / 100);
  const every = seeds.filter((s) => bandStyleOf(s) === 1);
  const ground = seeds.filter((s) => bandStyleOf(s) === 2);

  it('bands about 60% of buildings, some at every floor, some only over the ground floor', () => {
    const none = seeds.length - every.length - ground.length;
    expect(none).toBeGreaterThan(50);
    expect(none).toBeLessThan(110);
    expect(every.length).toBeGreaterThan(25);
    expect(ground.length).toBeGreaterThan(25);
  });

  it('splits a wall into storeys as the kit does', () => {
    expect(storeyHeight(12.4)).toBeCloseTo(3.1, 6);
    expect(storeyHeight(10)).toBeCloseTo(10 / 3, 6);
    expect(storeyHeight(2)).toBeCloseTo(2, 6);
  });

  it('draws a string course on each floor line for style 1, only the first for style 2', () => {
    const H = 12.4; // four storeys of 3.1 m
    const at = (y: number, seed: number) => storeyBands(y, H - y, 0.005, seed);
    const s1 = every[0]!;
    expect(at(3.1 + BANDS.courseM / 2, s1)[0]).toBeGreaterThan(0.9);
    expect(at(6.2 + BANDS.courseM / 2, s1)[0]).toBeGreaterThan(0.9);
    expect(at(4.6, s1)[0]).toBe(0);
    const s2 = ground[0]!;
    expect(at(3.1 + BANDS.courseM / 2, s2)[0]).toBeGreaterThan(0.9);
    expect(at(6.2 + BANDS.courseM / 2, s2)[0]).toBe(0);
  });

  it('casts a thin shadow under a course, and stands the wall on a plinth', () => {
    const H = 12.4;
    const s = every[1]!;
    expect(storeyBands(3.1 - BANDS.shadowM / 2, H - 3.1, 0.005, s)[1]).toBeGreaterThan(0.9);
    expect(storeyBands(BANDS.plinthM / 2, H, 0.005, s)[0]).toBeGreaterThan(0.9);
  });

  it('leaves no band on a building without them, above the eave, or on a wall too low to have floors', () => {
    const none = seeds.find((s) => bandStyleOf(s) === 0)!;
    expect(storeyBands(3.15, 9, 0.005, none)).toEqual([0, 0]);
    expect(storeyBands(3.15, -1, 0.005, every[0]!)).toEqual([0, 0]);
    expect(storeyBands(1.0, 1.5, 0.005, every[0]!)[0]).toBe(0);
  });

  it('stays in [0, 1] and fades the shadow out far away', () => {
    fc.assert(
      fc.property(fc.double({ min: -1, max: 40, noNaN: true }), fc.double({ min: -2, max: 40, noNaN: true }), fc.double({ min: 0.001, max: 10, noNaN: true }), fc.double({ min: -1, max: 1, noNaN: true }), (y, d, fp, seed) => {
        const [stone, shadow] = storeyBands(y, d, fp, seed);
        expect(stone).toBeGreaterThanOrEqual(0);
        expect(stone).toBeLessThanOrEqual(1);
        expect(shadow).toBeGreaterThanOrEqual(0);
        expect(shadow).toBeLessThanOrEqual(1);
        if (fp > 0.5) expect(shadow).toBe(0);
      }),
    );
  });

  it('defines what the scenery shader calls', () => {
    expect(STOREY_BANDS_WGSL).toContain('fn storeyBands(');
  });
});
