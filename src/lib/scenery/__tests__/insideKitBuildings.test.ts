import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { insideKitBuildings } from '../routeGround';
import { SCENERY_FOOTPRINTS } from '../sceneryFootprints.generated';

// A kit building as the route lists it: model units, `scaleXZ` absolute (metres × 0.001).
const mill = { id: 'd-osm-industrial-large-mill', instances: [{ position: [100, 0, 50] as [number, number, number], rotationY: 0, scale: 0.001, scaleXZ: [0.001, 0.001] as [number, number] }] };

describe('insideKitBuildings (routeGround)', () => {
  const fp = SCENERY_FOOTPRINTS['d-osm-industrial-large-mill']!;

  it('finds a point in the drawn model, its front included, and not one beside it', () => {
    const inside = insideKitBuildings([mill]);
    expect(inside(100, 50, 0.3)).toBe(true);
    // The mill's street front (its -z) stands past the plain works' box.
    expect(inside(100, 50 + fp.minZ + 1, 0.3)).toBe(true);
    expect(inside(100, 50 + fp.minZ - 1, 0.3)).toBe(false);
    expect(inside(100 + fp.maxX + 1, 50, 0.3)).toBe(false);
  });

  it('ignores what is not a kit building', () => {
    expect(insideKitBuildings([{ ...mill, id: 'e04-english-oak' }])(100, 50, 0)).toBe(false);
  });

  it('turns and stretches with the instance', () => {
    fc.assert(
      fc.property(fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }), fc.double({ min: 0.5, max: 2, noNaN: true }), (r, k) => {
        const inside = insideKitBuildings([{ id: mill.id, instances: [{ position: [0, 0, 0], rotationY: r, scale: 0.001, scaleXZ: [0.001 * k, 0.001] }] }]);
        // The model's +X lies along (cos r, -sin r): a point at 90 % of its stretched half-length is in, at 110 % out.
        const at = (f: number) => inside(Math.cos(r) * fp.maxX * k * f, -Math.sin(r) * fp.maxX * k * f, 0);
        return at(0.9) && !at(1.1);
      }),
    );
  });
});
