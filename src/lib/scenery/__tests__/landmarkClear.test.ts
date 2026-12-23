import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { clearBuildingsUnderLandmarks } from '../landmarkClear';

const at = (x: number, z: number): number[] => {
  const m = new Array<number>(16).fill(0);
  m[0] = 1; m[5] = 1; m[10] = 1; m[15] = 1; m[12] = x; m[14] = z;
  return m;
};

describe('landmark-clear: an OSM stand-in under a venue model is not drawn', () => {
  it('drops a d-osm building whose centre lies in a landmark footprint, and keeps the rest', () => {
    const under = at(3, -4);
    const beside = at(40, 0);
    const tree = at(1, 1);
    const groups = new Map([
      ['d-osm-commercial-medium', [under, beside]],
      ['e04-english-oak', [tree]],
    ]);
    const { kept, removed } = clearBuildingsUnderLandmarks(groups, [{ x: 0, z: 0, radius: 18 }]);
    expect(removed).toBe(1);
    expect(kept.get('d-osm-commercial-medium')).toEqual([beside]);
    // Only the OSM building kit is cleared: a tree by the landmark stays.
    expect(kept.get('e04-english-oak')).toEqual([tree]);
  });

  it('changes nothing without landmarks', () => {
    const groups = new Map([['d-osm-house-small', [at(0, 0)]]]);
    expect(clearBuildingsUnderLandmarks(groups, []).kept.get('d-osm-house-small')).toHaveLength(1);
  });

  it('never adds an instance, and removes exactly the buildings inside some footprint', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: -200, max: 200 }), fc.integer({ min: -200, max: 200 })), { maxLength: 30 }),
        fc.array(fc.record({ x: fc.integer({ min: -200, max: 200 }), z: fc.integer({ min: -200, max: 200 }), radius: fc.integer({ min: 1, max: 40 }) }), { maxLength: 4 }),
        (points, landmarks) => {
          const mats = points.map(([x, z]) => at(x, z));
          const { kept, removed } = clearBuildingsUnderLandmarks(new Map([['d-osm-x', mats]]), landmarks);
          const inside = mats.filter((m) => landmarks.some((l) => Math.hypot(m[12]! - l.x, m[14]! - l.z) < l.radius));
          expect(removed).toBe(inside.length);
          expect(kept.get('d-osm-x')!.length).toBe(mats.length - inside.length);
        },
      ),
    );
  });
});
