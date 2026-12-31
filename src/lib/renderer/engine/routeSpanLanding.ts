/**
 * Every bridge with land at both ends, for the route's own bridge GLBs
 * (OSM crossings and landmarks the layout placed): `placeCourse` draws them
 * and `planCourseRamps` gives them ramps, so both land each instance the
 * same way, against the water the engine actually built (`landSpan`).
 */

import { vec3 } from '../math/vec3';
import type { RouteCurve } from '../math/curve';
import { landSpan, type DrawnWaterAt } from '../../scenery/spanLanding';
import { nearestOnPolyline } from './sceneryClearance';
import { BRIDGE_SPANS } from '../../scenery/bridgeSpans.generated';

/** The kit GLBs are authored in millimetres. */
const ASSET_SCALE = 0.001;

interface SpanInstance {
  position: [number, number, number];
  rotationY: number;
  scale: number;
}

export interface RouteSpanLanding {
  /** The instance landed (moved or rescaled), or null when it cannot be. */
  land: <I extends SpanInstance>(id: string, inst: I) => I | null;
}

export const routeSpanLanding = (
  curvePoints: readonly (readonly [number, number, number])[],
  routeCurve: RouteCurve,
  wet: DrawnWaterAt,
): RouteSpanLanding => {
  let arcTotal = 0;
  for (let i = 1; i < curvePoints.length; i += 1) {
    arcTotal += Math.hypot(curvePoints[i]![0] - curvePoints[i - 1]![0], curvePoints[i]![2] - curvePoints[i - 1]![2]);
  }
  const sample = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  return {
    land: (id, inst) => {
      const near = nearestOnPolyline(curvePoints, inst.position[0], inst.position[2]);
      routeCurve.sample(arcTotal > 0 ? Math.max(0, Math.min(1, near.progress / arcTotal)) : 0, sample);
      const landed = landSpan({
        span: { id, position: inst.position, rotationY: inst.rotationY, scale: inst.scale / ASSET_SCALE },
        centre: [sample.position[0] ?? 0, sample.position[2] ?? 0],
        tangent: [sample.tangent[0] ?? 0, sample.tangent[2] ?? -1],
        wet,
        // A route GLB group draws one model: grow it, never swap it.
        swap: false,
      });
      if (!landed) return null;
      if (landed.position === inst.position) return inst;
      return {
        ...inst,
        position: [landed.position[0], landed.position[1], landed.position[2]],
        rotationY: landed.rotationY,
        scale: landed.scale * ASSET_SCALE,
      };
    },
  };
};

/** The route's GLB groups with every bridge instance landed; other groups as they are. */
export const landRouteGroups = <G extends { id: string; instances: readonly SpanInstance[] }>(
  groups: readonly G[],
  landing: RouteSpanLanding | null,
): G[] =>
  landing === null
    ? [...groups]
    : groups.map((group) =>
      group.id in BRIDGE_SPANS
        ? { ...group, instances: group.instances.flatMap((inst) => landing.land(group.id, inst) ?? []) }
        : group);
