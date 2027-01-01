/**
 * #1323 — the bridge approach ramps for a course, planned once per scene.
 *
 * The spans are the same ones `placeCourse` draws: the composed furniture's
 * spans (fitted to the river by `placeSpan`) and the route's own bridge GLBs.
 * Each synthetic span carries its OSM crossing's carriage and approaches;
 * hand-authored and generated bridges get ramps along their deck from the
 * model's kind. Planned before the scene's sprite pools, so trees and other
 * scenery can keep off the ramps (FR6) as they keep off the water.
 */

import type { TreeClimate } from '../../scenery/treeClimate';
import { mat4, type Mat4 } from '../math/mat4';
import { vec3 } from '../math/vec3';
import type { RouteCurve } from '../math/curve';
import type { WaterFootprint } from '../plan/waterFootprint';
import { placeFurniture } from '../../scenery/courseFurniture';
import { drawnWaterAt, drawnWaterWith } from '../../scenery/spanLanding';
import { landRouteGroups, routeSpanLanding } from './routeSpanLanding';
import { sampledCentreline } from '../../scenery/everyLegClearance';
import type { RoutePlacementsRegistry } from '../../scenery/routePlacements';
import { BRIDGE_SPANS } from '../../scenery/bridgeSpans.generated';
import {
  embankmentScrub,
  planBridgeRamps,
  rampFootprint,
  type RampPiece,
  type RampPlan,
  type RampSpan,
} from '../../scenery/bridgeRamps';
import { composeCourseExtras } from './coursePlacement';
import { nearestOnPolyline } from './sceneryClearance';
import { isSceneryRoute } from './rideSceneTypes';
import { authoredSpansOf, coveredBySpan, isGenericSpan } from '../../scenery/spanCover';

/** The kit GLBs are authored in millimetres. */
const ASSET_SCALE = 0.001;

/**
 * A ramp piece's model matrix (column-major): T · R_y · K, where K scales the
 * authored millimetres to world metres per axis and then shears y by
 * `shear` per metre of x. With `scaleX = scaleY = scaleZ = 1` and no shear
 * it is exactly what `placeCourse` builds for any other kit instance.
 */
export const rampPieceMatrix = (piece: RampPiece): Mat4 => {
  const kx = ASSET_SCALE * piece.scaleX;
  const ky = ASSET_SCALE * piece.scaleY;
  const kz = ASSET_SCALE * piece.scaleZ;
  const c = Math.cos(piece.rotationY);
  const s = Math.sin(piece.rotationY);
  const m = mat4();
  // Column 0: model +X → (kx along the rotated X, plus the shear's rise).
  m[0] = c * kx; m[1] = piece.shear * kx; m[2] = -s * kx; m[3] = 0;
  // Column 1: model +Y → straight up.
  m[4] = 0; m[5] = ky; m[6] = 0; m[7] = 0;
  // Column 2: model +Z → the rotated Z.
  m[8] = s * kz; m[9] = 0; m[10] = c * kz; m[11] = 0;
  m[12] = piece.position[0]; m[13] = piece.position[1]; m[14] = piece.position[2]; m[15] = 1;
  return m;
};

export interface CourseRampsInput {
  opts: { route?: unknown; routeId?: string | undefined };
  routeCurve: RouteCurve;
  totalDistanceMeters: number;
  waterEdgesForProgress: ((progress: number) => { left: number; right: number }) | undefined;
  reliefForProgress: ((progress: number) => number) | undefined;
  /** All of the course's water: a ramp stops short of it. */
  water: Pick<WaterFootprint, 'contains'>;
  placementsRegistry: RoutePlacementsRegistry;
  /** `embankment-scrub` — scrub over each embankment's tall upper slope by the bridge. */
  scrub?: boolean | undefined;
  /** `regional-hedgerows` — the climate whose trees the scrub plants; none keeps the English mix. */
  climate?: TreeClimate | undefined;
}

export interface CourseRamps {
  plans: RampPlan[];
  /** Ground the ramps stand on; other scenery keeps off it. */
  footprint: { contains: (x: number, z: number, margin?: number) => boolean };
  /** Each ramp model's instance matrices. */
  instanceMats: Map<string, Mat4[]>;
}

export const NO_RAMPS: CourseRamps = {
  plans: [],
  footprint: { contains: () => false },
  instanceMats: new Map(),
};

export const planCourseRamps = (input: CourseRampsInput): CourseRamps => {
  const { opts, routeCurve, totalDistanceMeters, waterEdgesForProgress, reliefForProgress, water } = input;
  const route = isSceneryRoute(opts.route) ? opts.route : null;
  const curvePoints = route?.curvePoints ?? [];
  if (!route || curvePoints.length < 2) return NO_RAMPS;
  const { composedFurniture, crossings } = composeCourseExtras(opts, totalDistanceMeters, input.placementsRegistry);
  const shore = (progress: number, side: 'left' | 'right'): number => {
    if (!waterEdgesForProgress) return 10;
    const edges = waterEdgesForProgress(progress);
    return side === 'left' ? edges.left : edges.right;
  };
  // The same landing `placeCourse` gives every span, so the ramps meet the drawn deck.
  const drawnWater = waterEdgesForProgress
    ? drawnWaterWith(drawnWaterAt(sampledCentreline(routeCurve), waterEdgesForProgress), water)
    : undefined;
  const routeGroups = landRouteGroups(
    route.sceneryGlbs ?? [],
    drawnWater ? routeSpanLanding(curvePoints, routeCurve, drawnWater) : null,
  );
  const furnitureSpans = placeFurniture({
    curve: routeCurve,
    routeMeters: totalDistanceMeters,
    shoreHalfWidth: shore,
    routeId: opts.routeId ?? null,
    extras: composedFurniture,
    ...(drawnWater ? { drawnWater } : {}),
  }).filter((p) => p.kind === 'span');
  const spans: RampSpan[] = furnitureSpans.map((p) => {
    const crossing = crossings.find((c) => Math.abs(c.progress - p.progress) < 1e-6);
    return {
      id: p.id,
      position: p.position,
      rotationY: p.rotationY,
      scale: p.scale ?? 1,
      ...(crossing?.carriage ? { carriage: crossing.carriage } : {}),
      ...(crossing?.approaches ? { approaches: crossing.approaches } : {}),
    };
  });
  // A generic bridge where an authored span stands is that span again: no ramps of its own.
  const authored = authoredSpansOf(furnitureSpans, routeGroups);
  for (const group of routeGroups) {
    if (!(group.id in BRIDGE_SPANS)) continue;
    for (const inst of group.instances) {
      if (isGenericSpan(group.id) && coveredBySpan(authored, inst.position[0], inst.position[2])) continue;
      spans.push({ id: group.id, position: inst.position, rotationY: inst.rotationY, scale: inst.scale / ASSET_SCALE });
    }
  }
  if (spans.length === 0) return NO_RAMPS;

  let arcTotal = 0;
  for (let i = 1; i < curvePoints.length; i += 1) {
    arcTotal += Math.hypot(curvePoints[i]![0] - curvePoints[i - 1]![0], curvePoints[i]![2] - curvePoints[i - 1]![2]);
  }
  const sample = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  const plans = planBridgeRamps(spans, {
    nearest: (x, z) => {
      const near = nearestOnPolyline(curvePoints, x, z);
      const progress = arcTotal > 0 ? Math.max(0, Math.min(1, near.progress / arcTotal)) : 0;
      routeCurve.sample(progress, sample);
      return {
        cx: sample.position[0] ?? 0,
        cz: sample.position[2] ?? 0,
        tx: sample.tangent[0] ?? 0,
        tz: sample.tangent[2] ?? -1,
        leftHalfWidth: shore(progress, 'left'),
        rightHalfWidth: shore(progress, 'right'),
        relief: reliefForProgress?.(progress) ?? 0,
      };
    },
    onWater: (x, z) => water.contains(x, z),
    landAt: route.terrain?.groundHeightAt,
  });
  const instanceMats = new Map<string, Mat4[]>();
  for (const plan of plans) {
    for (const piece of plan.pieces) {
      const list = instanceMats.get(piece.id) ?? [];
      list.push(rampPieceMatrix(piece));
      instanceMats.set(piece.id, list);
    }
  }
  const planted = input.scrub === true ? embankmentScrub(plans, (x, z) => water.contains(x, z), input.climate) : [];
  if (planted.length > 0) {
    for (const h of planted) {
      const list = instanceMats.get(h.id) ?? [];
      list.push(rampPieceMatrix({
        id: h.id, role: 'embankment', position: h.position, rotationY: h.rotationY,
        scaleX: h.scale, scaleY: h.scale, scaleZ: h.scale, shear: 0,
      }));
      instanceMats.set(h.id, list);
    }
  }
  return { plans, footprint: rampFootprint(plans), instanceMats };
};
