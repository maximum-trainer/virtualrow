import { describe, expect, it } from 'vitest';
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';
import { buildWaterStrip } from '../waterStrip';
import { routeWaterFootprint, withBasins } from '../waterFootprint';
import { basinsForRoute, BASIN_RADIUS_M } from '../basinFootprint';

describe('withBasins (#748 FR2)', () => {
  const pts = [vec3(0, 0, 0), vec3(0, 0, -200)];
  const curve = new RouteCurve(pts, false);
  const strip = buildWaterStrip(curve, { halfWidth: 10 });
  const base = routeWaterFootprint(strip);
  const { start, finish } = basinsForRoute(pts);
  const augmented = withBasins(base, [
    { centerX: start.center[0], centerZ: start.center[2], radius: start.radius },
    { centerX: finish.center[0], centerZ: finish.center[2], radius: finish.radius },
  ]);

  it('passes through the base footprint unchanged on the route', () => {
    // A point squarely on the ribbon (|x| < halfWidth, 0 ≥ z ≥ -200).
    expect(base.contains(0, -100)).toBe(true);
    expect(augmented.contains(0, -100)).toBe(true);
  });

  it('counts points inside a basin disc as water (so the bank sinks there)', () => {
    // Start basin centre sits at +25 Z, radius 25.
    expect(base.contains(0, 25)).toBe(false);
    expect(augmented.contains(0, 25)).toBe(true);
    // Finish basin centre at z = -225, radius 25.
    expect(augmented.contains(0, -225)).toBe(true);
  });

  it('leaves points outside the basin on the land side alone', () => {
    // Just past the basin's rim.
    expect(augmented.contains(BASIN_RADIUS_M + 5, BASIN_RADIUS_M)).toBe(false);
    expect(augmented.contains(0, BASIN_RADIUS_M * 2 + 1)).toBe(false);
  });

  it('is a no-op for an empty basin list', () => {
    const same = withBasins(base, []);
    expect(same).toBe(base);
  });
});
