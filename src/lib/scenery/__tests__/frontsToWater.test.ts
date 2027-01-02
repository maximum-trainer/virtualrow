import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { FRONTS_TO_WATER_METRES, courseNearestWithin, facesPoint } from '../buildingKit';

describe('fronts-to-water (buildingKit)', () => {
  const course: [number, number][] = [
    [-500, 0],
    [500, 0],
  ];

  it('finds the course\'s nearest point within reach, and nothing past it', () => {
    const near = courseNearestWithin(course);
    expect(near(120, -80)).toEqual([120, 0]);
    expect(near(0, FRONTS_TO_WATER_METRES + 1)).toBeNull();
  });

  it('a model and its half turn face opposite ways', () => {
    fc.assert(
      fc.property(fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }), fc.double({ min: -100, max: 100, noNaN: true }), fc.double({ min: 1, max: 100, noNaN: true }), (r, px, pz) => {
        const a = facesPoint(r, 0, 0, [px, pz]);
        const b = facesPoint(r + Math.PI, 0, 0, [px, pz]);
        return a !== b || Math.abs(-Math.sin(r) * px - Math.cos(r) * pz) < 1e-9;
      }),
    );
  });

  it('unturned, the model faces -z', () => {
    expect(facesPoint(0, 0, 0, [0, -10])).toBe(true);
    expect(facesPoint(0, 0, 0, [0, 10])).toBe(false);
  });
});
