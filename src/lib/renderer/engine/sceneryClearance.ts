/**
 * #761 — how close any drawn scenery model comes to the racing line,
 * published as `__ROWER3D_SCENERY_CLEARANCE`. For each drawn instance the
 * distance is from the route centreline to the nearest edge of the model's
 * footprint (centre distance less footprint radius). The scenery-clearance
 * spec asserts `min` stays at or above `thresholdM` over the whole route.
 *
 * Not `__ROWER3D_CLEARANCE`: that one is the oar blades' clearance (#737).
 */

import { keepClearHalfWidth } from '../../scenery/laneClearance';
import { BUILT_IN_FOOTPRINT_LOOKUP, footprintRadiusFor } from '../../scenery/sceneryFootprints';
import { BRIDGE_SPANS } from '../../scenery/bridgeSpans.generated';
import { RAMP_MODELS } from '../../scenery/bridgeRamps';
import { visitNearSegments } from '../../scenery/courseIndex';

/**
 * Same allowance as the placement property test (`clearanceProperty.test.ts`):
 * the nearest-centreline distance on a bend is a little shorter than the
 * perpendicular the placement used.
 */
export const BEND_TOLERANCE_METRES = 1;

/** The corridor every drawn model's footprint edge stays outside (D, the maintainer 2026-11-23). */
export const sceneryClearanceThreshold = (): number => keepClearHalfWidth() - BEND_TOLERANCE_METRES;

/**
 * Models that belong on or at the water's edge by design: lane and turn
 * buoys, bridge spans, the start pontoon, the finish-line flagpoles and
 * the distance posts that line the course.
 */
export const onWaterByDesign = (id: string): boolean =>
  id in BRIDGE_SPANS ||
  /bridge/.test(id) ||
  /buoy/.test(id) ||
  id.startsWith('a03-pontoon') ||
  id.startsWith('a07-distance-marker') ||
  id.startsWith('a12-regatta-flagpole') ||
  // #1323 — a bridge's approach ramps belong to the bridge: they start at
  // its abutment on the bank, so the corridor measure doesn't apply.
  RAMP_MODELS.includes(id);

export interface SceneryClearance {
  /** Drawn instances measured (on-water-by-design models excluded). */
  samples: number;
  /** Smallest footprint-edge distance to the centreline, metres; null before any sample. */
  min: number | null;
  /** The model id that set `min`. */
  minId: string | null;
  /** Distance along the route (metres) of the centreline point nearest that instance. */
  minProgress: number | null;
  thresholdM: number;
}

export const emptySceneryClearance = (): SceneryClearance => ({
  samples: 0,
  min: null,
  minId: null,
  minProgress: null,
  thresholdM: sceneryClearanceThreshold(),
});

type Polyline3 = readonly (readonly [number, number, number])[];

/** Per centreline: its XZ points and the arc length to each, for `visitNearSegments`. */
const flattened = new WeakMap<Polyline3, { xz: [number, number][]; walked: Float64Array }>();
const flatten = (points: Polyline3): { xz: [number, number][]; walked: Float64Array } => {
  const held = flattened.get(points);
  if (held && held.xz.length === points.length && held.xz[0]?.[0] === points[0]?.[0] && held.xz.at(-1)?.[1] === points.at(-1)?.[2]) {
    return held;
  }
  const xz = points.map((p): [number, number] => [p[0], p[2]]);
  const walked = new Float64Array(points.length);
  for (let i = 1; i < points.length; i += 1) {
    const dx = xz[i]![0] - xz[i - 1]![0];
    const dz = xz[i]![1] - xz[i - 1]![1];
    walked[i] = walked[i - 1]! + Math.sqrt(dx * dx + dz * dz);
  }
  const fresh = { xz, walked };
  flattened.set(points, fresh);
  return fresh;
};

/**
 * Nearest point on the XZ polyline: distance to it and arc length to it.
 * Only the segments near (x, z) are measured (#729 FR6); the first strict
 * minimum, as a scan of every segment finds it.
 */
export const nearestOnPolyline = (points: Polyline3, x: number, z: number): { distance: number; progress: number } => {
  if (points.length === 1) return { distance: Math.hypot(x - points[0]![0], z - points[0]![2]), progress: 0 };
  let best = Infinity;
  let bestProgress = 0;
  let bestI = -1;
  const { xz, walked } = flatten(points);
  visitNearSegments(xz, x, z, (i) => {
    if (i + 1 >= xz.length) return best;
    const [ax, az] = xz[i]!;
    const dx = xz[i + 1]![0] - ax;
    const dz = xz[i + 1]![1] - az;
    const len2 = dx * dx + dz * dz;
    const len = Math.sqrt(len2);
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2)) : 0;
    const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
    if (d < best || (d === best && i < bestI)) {
      best = d;
      bestI = i;
      bestProgress = walked[i]! + t * len;
    }
    return best;
  });
  return { distance: best, progress: bestProgress };
};

/**
 * Measure every drawn instance. `instances` maps model id to its instance
 * matrices (column-major, translation in 12/14).
 */
export const measureSceneryClearance = (
  out: SceneryClearance,
  centreline: readonly (readonly [number, number, number])[],
  drawn: Iterable<string>,
  instances: ReadonlyMap<string, readonly Float32Array[]>,
  skip: (id: string) => boolean = () => false,
): SceneryClearance => {
  out.samples = 0;
  out.min = null;
  out.minId = null;
  out.minProgress = null;
  return addSceneryClearance(out, centreline, drawn, instances, skip);
};

/**
 * #1149 — fold more drawn models into a measurement without starting over.
 * Re-measuring every instance each time one model loaded cost ~100 ms of
 * `nearestOnPolyline` at 4x CPU in the frame after it, in test mode.
 */
export const addSceneryClearance = (
  out: SceneryClearance,
  centreline: readonly (readonly [number, number, number])[],
  drawn: Iterable<string>,
  instances: ReadonlyMap<string, readonly Float32Array[]>,
  skip: (id: string) => boolean = () => false,
): SceneryClearance => {
  if (centreline.length === 0) return out;
  for (const id of drawn) {
    if (onWaterByDesign(id) || skip(id)) continue;
    const mats = instances.get(id);
    if (!mats || mats.length === 0) continue;
    const radius = footprintRadiusFor(id, BUILT_IN_FOOTPRINT_LOOKUP);
    for (const m of mats) {
      const near = nearestOnPolyline(centreline, m[12]!, m[14]!);
      const edge = near.distance - radius;
      out.samples += 1;
      if (out.min === null || edge < out.min) {
        out.min = edge;
        out.minId = id;
        out.minProgress = near.progress;
      }
    }
  }
  return out;
};
