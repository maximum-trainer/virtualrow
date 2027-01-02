import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { RouteCurve } from '../../renderer/math/curve';
import { vec3 } from '../../renderer/math/vec3';
import { visitNearSegments } from '../courseIndex';
import { courseShore } from '../terrainShore';

const curve = new RouteCurve(Array.from({ length: 60 }, (_, i) => vec3(Math.sin(i / 4) * 300, 0, -i * 50)), false);
const shore = courseShore({ curve, edgesForProgress: () => ({ left: 20, right: 30 }) });
const metre = fc.double({ min: -3000, max: 3000, noNaN: true });

describe('courseShore', () => {
  it('law: a point lies as far from the water as from the nearest stretch of the course, less the water’s half-width', () => {
    fc.assert(fc.property(metre, metre, (x, z) => {
      const { points } = shore;
      const nearest = Math.min(...points.slice(1).map(([bx, bz], k) => {
        const [ax, az] = points[k]!;
        const [dx, dz] = [bx - ax, bz - az];
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        return Math.hypot(x - ax - t * dx, z - az - t * dz);
      }));
      const { shoreM, side } = shore.at(x, z);
      expect(shoreM).toBeCloseTo(nearest - (side === 'left' ? 20 : 30), 6);
    }));
  });

  it('asks only some of the course’s stretches', () => {
    let asked = 0;
    visitNearSegments(shore.points, 50, -1500, (k) => {
      asked += 1;
      const [x, z] = shore.points[k]!;
      return Math.hypot(x - 50, z + 1500);
    });
    expect(asked).toBeLessThan(shore.points.length / 2);
  });
});
