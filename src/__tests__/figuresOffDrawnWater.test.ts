/**
 * People on the bank never stand on the water the scene draws.
 *
 * Seen on the Aarkanaal course (rownative 140) on dev: walkers and runners on
 * the water, near the right bank, a hundred metres into the row. The course
 * rows out up the canal and back along a line a few metres over the east
 * bank, so the water strip bridges the gap between the two legs. The towpath
 * on that bank is under the bridged water, and the figures were placed only
 * past the measured shore, never checked against the water actually drawn.
 *
 * This lays out a course of the same shape with a footpath on the east bank,
 * builds the drawn water as the engine does (`rideScene.ts`: parallel legs
 * bridged, then the strip's footprint) and walks the boat down the course,
 * checking every figure drawn.
 */
import { describe, expect, it } from 'vitest';
import { eastTowpath, layOut } from './fixtures/outAndBackBridges';
import { RouteCurve } from '../lib/renderer/math/curve';
import { vec3 } from '../lib/renderer/math/vec3';
import { buildWaterStrip } from '../lib/renderer/plan/waterStrip';
import { routeWaterFootprint } from '../lib/renderer/plan/waterFootprint';
import { bridgeParallelLegs, islandLand } from '../lib/renderer/plan/parallelLegs';
import { createSceneLife } from '../lib/renderer/engine/sceneLife';

const telemetry = () => ({
  wildlife: { total: 0, drawn: 0, scattered: 0, kitFailed: 0, near: [] },
  coachLaunch: { visible: false, s: 0, lateral: 0, gapM: 0, kitFailed: false, coach: { drawn: false, facingErrorDeg: 0 } },
  figures: { total: 0, drawn: 0, parts: 0, kitFailed: 0, near: [], startVenue: null },
});

describe('people on the bank keep off the drawn water', () => {
  it('on an out-and-back course whose return leg runs over the towpath bank', async () => {
    const route = await layOut('high', [eastTowpath]);
    const points = route.curvePoints ?? [];
    const curve = new RouteCurve(points.map(([x, y, z]) => vec3(x, y, z)), !!route.isClosedLoop);
    const legs = bridgeParallelLegs(curve, route.waterEdgesForProgress, { isLand: islandLand(route.lakePolygons) });
    const water = routeWaterFootprint(buildWaterStrip(curve, { edgesForProgress: legs.edgesForProgress }));
    const total = route.totalDistanceMeters ?? curve.approximateLength(32);
    const t = telemetry();
    const life = createSceneLife({
      routeCurve: curve,
      totalDistanceMeters: total,
      routeKey: 'bridge-land-test',
      tier: 'extra-high',
      telemetry: t,
      waterEdgesForProgress: route.waterEdgesForProgress,
      towpathForProgress: route.towpathForProgress,
      onDrawnWater: (x, z) => water.contains(x, z),
    });
    expect(t.figures.total).toBeGreaterThan(0);
    const at = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
    let drawn = 0;
    for (let boatS = 0; boatS < total; boatS += 100) {
      life.update({ time: boatS / 4, boatS, direction: 1, structuredWorkout: false, finished: false }, { setInstances: () => {} });
      for (const { s, d } of t.figures.near) {
        const p = curve.sample(Math.min(1, s / total), at);
        const len = Math.hypot(p.tangent[0]!, p.tangent[2]!) || 1;
        const x = p.position[0]! + (-p.tangent[2]! / len) * d;
        const z = p.position[2]! + (p.tangent[0]! / len) * d;
        drawn += 1;
        expect({ s: Math.round(s), d: Math.round(d), onWater: water.contains(x, z) })
          .toEqual({ s: Math.round(s), d: Math.round(d), onWater: false });
      }
    }
    expect(drawn).toBeGreaterThan(0);
  }, 60_000);
});
