import { describe, expect, it } from 'vitest';
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';
import { buildWaterStrip } from '../waterStrip';
import { routeWaterFootprint, withBasins } from '../waterFootprint';
import { basinsForRoute, BASIN_RADIUS_M } from '../basinFootprint';

describe('withBasins (#748 FR2, #1033 — half-disc centred on terminus)', () => {
  const pts = [vec3(0, 0, 0), vec3(0, 0, -200)];
  const curve = new RouteCurve(pts, false);
  const strip = buildWaterStrip(curve, { halfWidth: 10 });
  const base = routeWaterFootprint(strip);
  const { start, finish } = basinsForRoute(pts);
  const augmented = withBasins(base, [
    { centerX: start.center[0]!, centerZ: start.center[2]!, radius: start.radius },
    { centerX: finish.center[0]!, centerZ: finish.center[2]!, radius: finish.radius },
  ]);

  it('passes through the base footprint unchanged on the route', () => {
    expect(base.contains(0, -100)).toBe(true);
    expect(augmented.contains(0, -100)).toBe(true);
  });

  it('counts points inside a basin disc as water (so the bank sinks there)', () => {
    // Under #1033 each basin is centred on its terminus itself. Points just
    // outside the ribbon but inside the basin radius are now water.
    expect(base.contains(0, BASIN_RADIUS_M - 1)).toBe(false);
    expect(augmented.contains(0, BASIN_RADIUS_M - 1)).toBe(true);
    expect(augmented.contains(0, -200 - (BASIN_RADIUS_M - 1))).toBe(true);
  });

  it('leaves points outside the basin on the land side alone', () => {
    // Just past the basin's rim, measured from the terminus itself.
    expect(augmented.contains(BASIN_RADIUS_M + 5, 0)).toBe(false);
    expect(augmented.contains(0, BASIN_RADIUS_M + 1)).toBe(false);
  });

  it('is a no-op for an empty basin list', () => {
    const same = withBasins(base, []);
    expect(same).toBe(base);
  });
});
