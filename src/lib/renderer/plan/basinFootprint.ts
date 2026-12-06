/**
 * #748 FR1 / FR9, #1033 — turning-basin footprint. Each route has a
 * half-circle of water at both termini, big enough for a single scull to
 * swing through 180° around a central turning buoy, the straight edge of
 * the half-circle flush with the end of the channel so the banks meet
 * the diameter.
 *
 * Geometry (#1033 D "Reuse a02 buoy, R=20m"):
 *   - The disc is centred on the terminus itself, straight edge
 *     perpendicular to the route tangent. The two ends of the diameter
 *     meet the left/right bank strips (`WATER_HALF_WIDTH_M`).
 *   - The curved rim extends into the half-plane on the far side of the
 *     finish line (`outwardAngle` on the basin footprint); for the finish
 *     basin the outward direction is +tangent, for the start basin −tangent.
 *   - The buoy (`a02-buoy-turn-cylinder`) sits in the middle of the
 *     half-disc, `BASIN_BUOY_OFFSET_M` out from the terminus along
 *     `outwardAngle` (`basinBuoyPosition`). The scull leaves the terminus,
 *     loops round it at `BASIN_TURN_RADIUS_M` and comes back to the
 *     terminus heading the other way (`basinTurn.ts`). The whole turn
 *     stays inside the half-disc.
 *
 * `buildBasinDisc` emits the half-disc as a centred fan over `[outwardAngle
 * − π/2, outwardAngle + π/2]`, packed with the same vertex layout as
 * `buildWaterStrip`'s output so the water pass draws both from one pipeline
 * (CLAUDE.md #627 water-strip exception).
 */

import { RouteCurve } from '../math/curve';
import { vec3, type Vec3 } from '../math/vec3';
import { WATER_SURFACE_Y, type WaterStripGeometry } from './waterStrip';

/**
 * #1033 D ("R=20m") — half-disc radius chosen to match the default water
 * channel half-width, so the two ends of the diameter meet the bank strips
 * seamlessly. Was 25 m under #748 (full disc one radius past the terminus).
 */
export const BASIN_RADIUS_M = 20;

/** How far into the half-disc the turning buoy sits: its middle. */
export const BASIN_BUOY_OFFSET_M = BASIN_RADIUS_M / 2;

/** Radius of the scull's loop round the buoy. Buoy offset + loop radius
 *  (15 m) and the loop's width (±5 m) stay inside the 20 m half-disc. */
export const BASIN_TURN_RADIUS_M = 5;

/** Default rim resolution for the basin half-disc. 32 keeps the arc smooth
 * at 20 m radius without blowing the water pass index budget. */
export const DEFAULT_BASIN_SEGMENTS = 32;

export interface BasinFootprint {
  /** Disc centre on the water plane (Y = `WATER_SURFACE_Y`). Under #1033
   *  this is the terminus itself — the midpoint of the straight edge. */
  center: Vec3;
  radius: number;
  /** Route heading at the terminus, radians, `atan2(tangentX, tangentZ)`. */
  tangentAngle: number;
  /**
   * #1033 — direction the half-disc's curved rim extends from the diameter,
   * `atan2(x, z)`. For the finish basin this is the route heading at the
   * terminus; for the start basin it is that heading + π (the half-disc
   * extends backwards beyond the start line).
   */
  outwardAngle: number;
}

export interface BasinsForRouteOptions {
  radius?: number;
  closed?: boolean;
}

/**
 * Two basins per route, one at each terminus. On a closed loop the start and
 * finish share a terminus; the two basins coincide and callers de-duplicate
 * by comparing centres.
 */
export const basinsForRoute = (
  points: readonly Vec3[],
  options: BasinsForRouteOptions = {},
): { start: BasinFootprint; finish: BasinFootprint } => {
  const radius = options.radius ?? BASIN_RADIUS_M;
  if (points.length < 2) {
    return {
      start: zeroBasin(),
      finish: zeroBasin(),
    };
  }
  const curve = new RouteCurve(points, options.closed ?? false);
  const startSample = curve.sample(0);
  const finishSample = curve.sample(1);
  // #1033 — each basin is centred on its terminus itself (the midpoint of
  // the straight edge of the half-disc). The curved rim extends in the
  // half-plane away from the route: −tangent at the start, +tangent at the
  // finish.
  const startAngle = startSample.angle ?? 0;
  const finishAngle = finishSample.angle ?? 0;
  const startCenter = vec3(startSample.position[0], WATER_SURFACE_Y, startSample.position[2]);
  const finishCenter = vec3(finishSample.position[0], WATER_SURFACE_Y, finishSample.position[2]);
  return {
    start: {
      center: startCenter,
      radius,
      tangentAngle: startAngle,
      outwardAngle: startAngle + Math.PI,
    },
    finish: {
      center: finishCenter,
      radius,
      tangentAngle: finishAngle,
      outwardAngle: finishAngle,
    },
  };
};

const zeroBasin = (): BasinFootprint => ({
  center: vec3(0, WATER_SURFACE_Y, 0),
  radius: 0,
  tangentAngle: 0,
  outwardAngle: 0,
});

/** Where the basin's turning buoy sits: `BASIN_BUOY_OFFSET_M` along the
 *  outward direction from the terminus. Not on the terminus itself, where
 *  it sat under the boat's start pose and was never seen. */
export const basinBuoyPosition = (basin: BasinFootprint): Vec3 =>
  vec3(
    basin.center[0] + Math.sin(basin.outwardAngle) * Math.min(BASIN_BUOY_OFFSET_M, basin.radius),
    WATER_SURFACE_Y,
    basin.center[2] + Math.cos(basin.outwardAngle) * Math.min(BASIN_BUOY_OFFSET_M, basin.radius),
  );

export interface BuildBasinDiscOptions {
  /** Rim subdivisions; default 32. */
  segments?: number;
}

export interface BasinDiscGeometry {
  /** Interleaved x,y,z. `segments + 1` vertices total (centre + rim). */
  positions: Float32Array;
  /** Per-vertex `(left, right)` shore distances. Width of the whole disc
   *  on each side, matching the water-strip convention; the renderer uses
   *  this for the water-edge sampler (#894). */
  shore: Float32Array;
  indices: Uint16Array;
}

/**
 * #1033 — centred triangle fan over the half-disc: `segments + 1` rim
 * vertices sweeping `[outwardAngle − π/2, outwardAngle + π/2]`, plus the
 * centre at the straight edge's midpoint. Winding is CCW when viewed from
 * +Y so the surface faces the sky, matching `buildWaterStrip`.
 */
export const buildBasinDisc = (
  basin: BasinFootprint,
  options: BuildBasinDiscOptions = {},
): BasinDiscGeometry => {
  const segments = Math.max(3, options.segments ?? DEFAULT_BASIN_SEGMENTS);
  const rimVerts = segments + 1;
  const vertexCount = rimVerts + 1; // centre + rim
  const positions = new Float32Array(vertexCount * 3);
  const shore = new Float32Array(vertexCount * 2);

  positions[0] = basin.center[0];
  positions[1] = WATER_SURFACE_Y;
  positions[2] = basin.center[2];
  shore[0] = basin.radius;
  shore[1] = basin.radius;

  // The "angle" convention the route curve uses is `atan2(x, z)`, so a
  // heading `a` points toward (sin a, cos a). Sweep the rim from
  // `outwardAngle − π/2` (one end of the diameter) to `outwardAngle + π/2`
  // (the other end), passing through `outwardAngle` (the rim's apex). This
  // winds the centre-rim fan CCW when viewed from +Y — same as the water
  // strip — so the `signedArea < 0` convention in `buildBasinDisc`'s
  // winding test still holds.
  const start = basin.outwardAngle - Math.PI / 2;
  const end = basin.outwardAngle + Math.PI / 2;
  for (let i = 0; i < rimVerts; i += 1) {
    const t = segments === 0 ? 0 : i / segments;
    const theta = start + (end - start) * t;
    const x = basin.center[0] + Math.sin(theta) * basin.radius;
    const z = basin.center[2] + Math.cos(theta) * basin.radius;
    const o = (i + 1) * 3;
    positions[o] = x;
    positions[o + 1] = WATER_SURFACE_Y;
    positions[o + 2] = z;
    const s = (i + 1) * 2;
    shore[s] = basin.radius * 2;
    shore[s + 1] = basin.radius * 2;
  }

  const indices = new Uint16Array(segments * 3);
  for (let i = 0; i < segments; i += 1) {
    const o = i * 3;
    indices[o] = 0;
    indices[o + 1] = i + 1;
    indices[o + 2] = i + 2;
  }

  return { positions, shore, indices };
};

/**
 * Concatenates the water strip, start basin and finish basin into one
 * `WaterStripGeometry`-shaped buffer so the water pass draws them in a
 * single indexed call. Basin index offsets account for the strip's own
 * vertices.
 */
export const appendBasinDiscsToStrip = (
  strip: WaterStripGeometry,
  curve: RouteCurve | null,
  options: { radius?: number; segments?: number; closed?: boolean } = {},
): WaterStripGeometry => {
  if (!curve || curve.length < 2) return strip;
  // Pull the terminus tangents + positions off the existing curve sample so
  // we don't rebuild it. basinsForRoute expects control points, so sample
  // the curve directly instead.
  const radius = options.radius ?? BASIN_RADIUS_M;
  const startSample = curve.sample(0);
  const finishSample = curve.sample(1);
  const startAngle = startSample.angle ?? 0;
  const finishAngle = finishSample.angle ?? 0;
  // #1033 — half-disc centred on the terminus (midpoint of the straight
  // edge), curved rim extending outward: back along −tangent at the start,
  // forward along +tangent at the finish.
  const start: BasinFootprint = {
    center: vec3(startSample.position[0], WATER_SURFACE_Y, startSample.position[2]),
    radius,
    tangentAngle: startAngle,
    outwardAngle: startAngle + Math.PI,
  };
  const finish: BasinFootprint = {
    center: vec3(finishSample.position[0], WATER_SURFACE_Y, finishSample.position[2]),
    radius,
    tangentAngle: finishAngle,
    outwardAngle: finishAngle,
  };
  const startDisc = buildBasinDisc(start, { segments: options.segments });
  const finishDisc = buildBasinDisc(finish, { segments: options.segments });

  const stripVerts = strip.positions.length / 3;
  const startVerts = startDisc.positions.length / 3;
  const finishVerts = finishDisc.positions.length / 3;
  const totalVerts = stripVerts + startVerts + finishVerts;

  if (totalVerts > 0xffff) {
    // Water strip + basins would exceed the uint16 index space. This only
    // happens on marathon-length routes whose strip is already near the
    // limit; the basin is cheap to drop rather than widen the index buffer.
    return strip;
  }

  const positions = new Float32Array(totalVerts * 3);
  const shore = new Float32Array(totalVerts * 2);
  positions.set(strip.positions, 0);
  shore.set(strip.shore, 0);
  positions.set(startDisc.positions, stripVerts * 3);
  shore.set(startDisc.shore, stripVerts * 2);
  positions.set(finishDisc.positions, (stripVerts + startVerts) * 3);
  shore.set(finishDisc.shore, (stripVerts + startVerts) * 2);

  const totalIndices = strip.indices.length + startDisc.indices.length + finishDisc.indices.length;
  const indices = new Uint16Array(totalIndices);
  indices.set(strip.indices, 0);
  for (let i = 0; i < startDisc.indices.length; i += 1) {
    indices[strip.indices.length + i] = startDisc.indices[i] + stripVerts;
  }
  const base = strip.indices.length + startDisc.indices.length;
  const finishOffset = stripVerts + startVerts;
  for (let i = 0; i < finishDisc.indices.length; i += 1) {
    indices[base + i] = finishDisc.indices[i] + finishOffset;
  }
  return { positions, shore, indices };
};
