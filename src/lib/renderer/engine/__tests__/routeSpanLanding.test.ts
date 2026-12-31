import { describe, expect, it } from 'vitest';
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';
import { landRouteGroups, routeSpanLanding } from '../routeSpanLanding';
import { drawnWaterAt, spanDeckEnds, spanLanded } from '../../../scenery/spanLanding';
import { sampledCentreline } from '../../../scenery/everyLegClearance';

// A straight course north (−z) along x = 0, 1 km long.
const points: [number, number, number][] = Array.from({ length: 11 }, (_, i) => [0, 0, -i * 100]);
const curve = new RouteCurve(points.map(([x, y, z]) => vec3(x, y, z)));
const ASSET = 0.001;

describe('routeSpanLanding — the route\'s own bridge GLBs land like the course spans', () => {
  // Fitted to 10 m of water, but the scene draws 45 m on the east bank.
  const wet = drawnWaterAt(sampledCentreline(curve), () => ({ left: 10, right: 45 }));
  const bridge = { position: [0, 0, -500] as [number, number, number], rotationY: Math.PI, scale: ASSET };
  const tree = { position: [60, 0, -500] as [number, number, number], rotationY: 0, scale: ASSET };

  it('moves and grows a bridge whose deck end is in the water, keeping its model', () => {
    const [bridges, trees] = landRouteGroups(
      [{ id: 'c02-bridge-road-concrete', instances: [bridge] }, { id: 'e01-tree', instances: [tree] }],
      routeSpanLanding(points, curve, wet),
    );
    expect(bridges!.id).toBe('c02-bridge-road-concrete');
    const landed = bridges!.instances[0]!;
    expect(landed.scale).toBeGreaterThan(bridge.scale);
    const span = { id: 'c02-bridge-road-concrete', position: landed.position, rotationY: landed.rotationY, scale: landed.scale / ASSET };
    expect(spanLanded(span, wet)).toBe(true);
    for (const [x, z] of spanDeckEnds(span)!) expect(wet(x, z)).toBe(false);
    expect(trees!.instances).toEqual([tree]);
  });

  it('leaves out a bridge its own model cannot carry to land', () => {
    const wide = drawnWaterAt(sampledCentreline(curve), () => ({ left: 150, right: 150 }));
    const [bridges] = landRouteGroups([{ id: 'c02-bridge-road-concrete', instances: [bridge] }], routeSpanLanding(points, curve, wide));
    expect(bridges!.instances).toEqual([]);
  });

  it('changes nothing without a landing', () => {
    const groups = [{ id: 'c02-bridge-road-concrete', instances: [bridge] }];
    expect(landRouteGroups(groups, null)).toEqual(groups);
  });
});
