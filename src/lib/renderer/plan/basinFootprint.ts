/**
 * #748 FR1 / FR9 — turning-basin footprint. Each route has a circular patch
 * of water at both termini, big enough for a racing eight (~17 m) to swing
 * through 180°. The basin is derived from the route polyline, not authored:
 * `basinsForRoute(controlPoints)` returns the start and finish discs tangent
 * to the first and last segments.
 *
 * Geometry decisions (per the issue):
 *   D1-b: 50 m diameter → `BASIN_RADIUS_M = 25`.
 *   D3-a: tangent to the terminus segment, centred one radius beyond the
 *   terminus along that tangent. The boat enters the basin travelling along
 *   the route and can swing through the centre to leave in the opposite
 *   direction.
 *
 * `buildBasinDisc` emits a water-plane disc as a centred fan, packed with
 * the same vertex layout as `buildWaterStrip`'s output so the water pass
 * can draw both from one pipeline (CLAUDE.md #627 water-strip exception).
 */

import { RouteCurve } from '../math/curve';
import { vec3, type Vec3 } from '../math/vec3';
import { WATER_SURFACE_Y, type WaterStripGeometry } from './waterStrip';

/** D1-b: a 50 m-diameter basin, 3× an eight's hull length. */
export const BASIN_RADIUS_M = 25;

/** Default rim resolution for the basin disc. 32 keeps the edge smooth at
 * 25 m radius without blowing the water pass index budget. */
export const DEFAULT_BASIN_SEGMENTS = 32;

export interface BasinFootprint {
  /** Disc centre on the water plane (Y = `WATER_SURFACE_Y`). */
  center: Vec3;
  radius: number;
  /** Route heading at the terminus, radians, `atan2(tangentX, tangentZ)`. */
  tangentAngle: number;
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
  // Start: one radius back along the tangent. The tangent points down the
  // route (forward), so `terminus - tangent · radius` sits behind the start.
  const startCenter = vec3(
    startSample.position[0] - startSample.tangent[0] * radius,
    WATER_SURFACE_Y,
    startSample.position[2] - startSample.tangent[2] * radius,
  );
  // Finish: one radius forward along the tangent at progress 1.
  const finishCenter = vec3(
    finishSample.position[0] + finishSample.tangent[0] * radius,
    WATER_SURFACE_Y,
    finishSample.position[2] + finishSample.tangent[2] * radius,
  );
  return {
    start: { center: startCenter, radius, tangentAngle: startSample.angle ?? 0 },
    finish: { center: finishCenter, radius, tangentAngle: finishSample.angle ?? 0 },
  };
};

const zeroBasin = (): BasinFootprint => ({
  center: vec3(0, WATER_SURFACE_Y, 0),
  radius: 0,
  tangentAngle: 0,
});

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
 * Centred triangle fan around the basin centre. Winding is CCW when viewed
 * from +Y so the surface faces the sky, matching `buildWaterStrip`.
 */
export const buildBasinDisc = (
  basin: BasinFootprint,
  options: BuildBasinDiscOptions = {},
): BasinDiscGeometry => {
  const segments = Math.max(3, options.segments ?? DEFAULT_BASIN_SEGMENTS);
  const vertexCount = segments + 1; // centre + rim
  const positions = new Float32Array(vertexCount * 3);
  const shore = new Float32Array(vertexCount * 2);

  positions[0] = basin.center[0];
  positions[1] = WATER_SURFACE_Y;
  positions[2] = basin.center[2];
  shore[0] = basin.radius;
  shore[1] = basin.radius;

  for (let i = 0; i < segments; i += 1) {
    // -sin so the rim sweeps +X → −Z: triangle (centre, rim[i], rim[i+1])
    // winds CCW from +Y, matching the water strip's sky-facing normal.
    const theta = (i / segments) * Math.PI * 2;
    const x = basin.center[0] + Math.cos(theta) * basin.radius;
    const z = basin.center[2] - Math.sin(theta) * basin.radius;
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
    indices[o + 2] = i === segments - 1 ? 1 : i + 2;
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
  const start: BasinFootprint = {
    center: vec3(
      startSample.position[0] - startSample.tangent[0] * radius,
      WATER_SURFACE_Y,
      startSample.position[2] - startSample.tangent[2] * radius,
    ),
    radius,
    tangentAngle: startSample.angle ?? 0,
  };
  const finish: BasinFootprint = {
    center: vec3(
      finishSample.position[0] + finishSample.tangent[0] * radius,
      WATER_SURFACE_Y,
      finishSample.position[2] + finishSample.tangent[2] * radius,
    ),
    radius,
    tangentAngle: finishSample.angle ?? 0,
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
