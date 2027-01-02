import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { clearBuildingsUnderLandmarks, insideFootprint, type LandmarkFootprint } from '../landmarkClear';

const at = (x: number, z: number): number[] => {
  const m = new Array<number>(16).fill(0);
  m[0] = 1; m[5] = 1; m[10] = 1; m[15] = 1; m[12] = x; m[14] = z;
  return m;
};

/** A 40 x 16 m landmark at the origin, unturned. */
const box = (over: Partial<LandmarkFootprint> = {}): LandmarkFootprint => ({ x: 0, z: 0, rotationY: 0, minX: -20, maxX: 20, minZ: -8, maxZ: 8, ...over });

describe('landmark-clear: an OSM stand-in under a venue model is not drawn', () => {
  it('drops a d-osm building whose centre lies on a landmark footprint, and keeps the rest', () => {
    const under = at(3, -4);
    const beside = at(40, 0);
    const tree = at(1, 1);
    const groups = new Map([
      ['d-osm-commercial-medium', [under, beside]],
      ['e04-english-oak', [tree]],
    ]);
    const { kept, removed } = clearBuildingsUnderLandmarks(groups, [box()]);
    expect(removed).toBe(1);
    expect(kept.get('d-osm-commercial-medium')).toEqual([beside]);
    // Only the OSM building kit is cleared: a tree by the landmark stays.
    expect(kept.get('e04-english-oak')).toEqual([tree]);
  });

  it('tests the footprint rectangle, not a circle: a house 12 m beside a long thin treeline stays', () => {
    const { removed } = clearBuildingsUnderLandmarks(new Map([['d-osm-house-small', [at(0, 14)]]]), [box({ minZ: -6, maxZ: 6 })]);
    expect(removed).toBe(0);
  });

  it('turns the footprint with the model (mat4FromRotationY)', () => {
    // Turned a quarter, the 40 m length runs along world Z.
    const turned = box({ rotationY: Math.PI / 2 });
    expect(insideFootprint(turned, 0, 15)).toBe(true);
    expect(insideFootprint(turned, 15, 0)).toBe(false);
    expect(insideFootprint(box(), 15, 0)).toBe(true);
  });

  it('changes nothing without landmarks', () => {
    const groups = new Map([['d-osm-house-small', [at(0, 0)]]]);
    expect(clearBuildingsUnderLandmarks(groups, []).kept.get('d-osm-house-small')).toHaveLength(1);
  });

  it('never adds an instance, and removes exactly the buildings on some footprint', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: -200, max: 200 }), fc.integer({ min: -200, max: 200 })), { maxLength: 30 }),
        fc.array(
          fc.record({ x: fc.integer({ min: -200, max: 200 }), z: fc.integer({ min: -200, max: 200 }), rotationY: fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }), half: fc.integer({ min: 1, max: 40 }) }),
          { maxLength: 4 },
        ),
        (points, raw) => {
          const landmarks = raw.map(({ half, ...l }) => ({ ...l, minX: -half, maxX: half, minZ: -half / 2, maxZ: half / 2 }));
          const mats = points.map(([x, z]) => at(x, z));
          const { kept, removed } = clearBuildingsUnderLandmarks(new Map([['d-osm-x', mats]]), landmarks);
          const inside = mats.filter((m) => landmarks.some((l) => insideFootprint(l, m[12]!, m[14]!)));
          expect(removed).toBe(inside.length);
          expect(kept.get('d-osm-x')!.length).toBe(mats.length - inside.length);
          // A point on a footprint is never farther from its centre than the corner.
          for (const m of inside) {
            expect(landmarks.some((l) => Math.hypot(m[12]! - l.x, m[14]! - l.z) <= Math.hypot(l.maxX, l.maxZ) + 1e-6)).toBe(true);
          }
        },
      ),
    );
  });
});

describe('landmark-clear with a roof piece', () => {
  it("judges a roof piece by its building's centre, so the two go together", () => {
    const building = at(3, -4);
    const plant = at(25, -4); // off the landmark itself, on its building's roof
    const anchors = new Map<number[], readonly [number, number]>([[plant, [3, -4]]]);
    const groups = new Map([
      ['d-osm-commercial-medium', [building]],
      ['d-osm-roof-plant-a', [plant]],
    ]);
    const { kept } = clearBuildingsUnderLandmarks(groups, [box()], (m) => anchors.get(m) ?? [m[12]!, m[14]!]);
    expect(kept.get('d-osm-commercial-medium')).toEqual([]);
    expect(kept.get('d-osm-roof-plant-a')).toEqual([]);
    // Judged by its own centre it would have stayed.
    expect(clearBuildingsUnderLandmarks(groups, [box()]).kept.get('d-osm-roof-plant-a')).toEqual([plant]);
  });
});
