/**
 * #748 FR1 / FR9, #1033 — turning-basin footprint. Each route has a
 * half-circle of water at both termini, big enough for a single scull to
 * swing through 180° around a central turning buoy, the straight edge of
 * the half-circle flush with the end of the channel so the banks meet
 * the diameter.
 *
 * Geometry (#1033, #1183 D6):
 *   - The straight edge is the river's waterline across the terminus,
 *     perpendicular to the route tangent, so its two ends are the bank
 *     strips' last inner vertices and the diameter is the river's width
 *     there. The disc is centred on that waterline's midpoint.
 *   - The curved rim extends into the half-plane on the far side of the
 *     finish line (`outwardAngle` on the basin footprint); for the finish
 *     basin the outward direction is +tangent, for the start basin −tangent.
 *   - The buoy (`a02-buoy-turn-cylinder`) sits out from the terminus along
 *     `outwardAngle` (`basinBuoyPosition`). The scull leaves the terminus,
 *     loops round it and comes back to the terminus heading the other way
 *     (`basinTurn.ts`). `basinTurnFor` sizes buoy and loop so the whole
 *     turn stays inside the smaller half-disc.
 *
 * `buildBasinDisc` emits the half-disc as a centred fan over `[outwardAngle
 * − π/2, outwardAngle + π/2]`, packed with the same vertex layout as
 * `buildWaterStrip`'s output so the water pass draws both from one pipeline
 * (CLAUDE.md #627 water-strip exception).
 */

import { RouteCurve } from '../math/curve';
import { vec3, type Vec3 } from '../math/vec3';
import { DEFAULT_WATER_HALF_WIDTH_M, WATER_SURFACE_Y, type WaterEdges, type WaterStripGeometry } from './waterStrip';

/**
 * Radius of a basin when the route carries no water edges: half the default
 * channel width, so the diameter still meets the bank strips. #1183 D6 (maintainer,
 * 11 Dec): every basin's diameter matches the river's own width at its end
 * of the course (`basinsForCurve`), so this is a fallback only.
 */
export const BASIN_RADIUS_M = DEFAULT_WATER_HALF_WIDTH_M;

/** How far into the half-disc the turning buoy sits on a full-size basin. */
export const BASIN_BUOY_OFFSET_M = 10;

/** Radius of the scull's loop round the buoy on a full-size basin. Buoy
 *  offset + loop radius (15 m) and the loop's width (±5 m) stay inside a
 *  20 m half-disc; a smaller basin scales both down (`basinTurnFor`). */
export const BASIN_TURN_RADIUS_M = 5;

/** Default rim resolution for the basin half-disc. 32 keeps the arc smooth
 * at 20 m radius without blowing the water pass index budget. */
export const DEFAULT_BASIN_SEGMENTS = 32;

/** Ends of the course closer than this are the same point: a lap, no basin. */
const LOOP_ENDS_METRES = 1;

export interface BasinFootprint {
  /** Disc centre on the water plane (Y = `WATER_SURFACE_Y`): the midpoint of
   *  the river's waterline across the terminus (#1183), which is the
   *  terminus itself when the two banks are equally far from the route. */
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
  /** The route's own end point, where the scull starts its turn and the
   *  buoy is measured from. Omitted → `center`. */
  terminus?: Vec3;
}

export interface TerminusBasins {
  start: BasinFootprint;
  finish: BasinFootprint;
}

export interface BasinsForCurveOptions {
  /** Per-progress shore widths, as given to the water strip. Omitted →
   *  symmetric `DEFAULT_WATER_HALF_WIDTH_M`, the strip's own default. */
  edgesForProgress?: (progress: number) => WaterEdges;
  /** Forces one radius on both basins (smoke pages and tests). */
  radius?: number;
  /** A lap course: no basins. */
  closed?: boolean;
}

const terminusBasin = (
  curve: RouteCurve,
  t: 0 | 1,
  edges: WaterEdges,
  radius: number | undefined,
): BasinFootprint => {
  const s = curve.sample(t);
  const len = Math.hypot(s.tangent[0]!, s.tangent[2]!) || 1;
  const tx = s.tangent[0]! / len;
  const tz = s.tangent[2]! / len;
  // The water strip's perpendicular (tangent × up): its left vertex sits at
  // `position − perp·left`, its right at `position + perp·right`.
  const perpX = -tz;
  const perpZ = tx;
  const shift = (edges.right - edges.left) / 2;
  const angle = s.angle ?? Math.atan2(tx, tz);
  return {
    center: vec3(s.position[0]! + perpX * shift, WATER_SURFACE_Y, s.position[2]! + perpZ * shift),
    radius: radius ?? Math.max(0, (edges.left + edges.right) / 2),
    tangentAngle: angle,
    outwardAngle: t === 0 ? angle + Math.PI : angle,
    terminus: vec3(s.position[0], WATER_SURFACE_Y, s.position[2]),
  };
};

/**
 * #1183 FR1 / D6 — the two half-disc basins of a course. Each diameter is
 * the river's own waterline across its terminus, so the bank strips end on
 * the diameter's two ends and the rim leaves the bank tangentially: no gap,
 * no overlap, no square shoulders. Null on a lap course (the two ends meet)
 * or a curve too short to have ends.
 */
export const basinsForCurve = (
  curve: RouteCurve | null,
  options: BasinsForCurveOptions = {},
): TerminusBasins | null => {
  if (!curve || curve.length < 2 || options.closed) return null;
  const a = curve.sample(0).position;
  const b = curve.sample(1).position;
  const ax = a[0];
  const az = a[2];
  if (Math.hypot(b[0]! - ax!, b[2]! - az!) < LOOP_ENDS_METRES) return null;
  const edgesAt = options.edgesForProgress
    ?? ((): WaterEdges => ({ left: DEFAULT_WATER_HALF_WIDTH_M, right: DEFAULT_WATER_HALF_WIDTH_M }));
  return {
    start: terminusBasin(curve, 0, edgesAt(0), options.radius),
    finish: terminusBasin(curve, 1, edgesAt(1), options.radius),
  };
};

export type BasinsForRouteOptions = BasinsForCurveOptions;

/**
 * Two basins per route, one at each terminus, from the route's control
 * points. A lap course (or a degenerate route) gets zero-radius basins,
 * which every consumer skips.
 */
export const basinsForRoute = (
  points: readonly Vec3[],
  options: BasinsForRouteOptions = {},
): TerminusBasins => {
  const curve = points.length >= 2 ? new RouteCurve(points, options.closed ?? false) : null;
  return basinsForCurve(curve, options) ?? { start: zeroBasin(), finish: zeroBasin() };
};

const zeroBasin = (): BasinFootprint => ({
  center: vec3(0, WATER_SURFACE_Y, 0),
  radius: 0,
  tangentAngle: 0,
  outwardAngle: 0,
});

/** Room the scull has for its turn: the basin's radius less how far the
 *  terminus sits off the disc's centre (an asymmetric river). */
const turnRoom = (basin: BasinFootprint): number => {
  const t = basin.terminus ?? basin.center;
  return basin.radius - Math.hypot(t[0]! - basin.center[0]!, t[2]! - basin.center[2]!);
};

export interface BasinTurnSize {
  /** Buoy distance out from the terminus, metres. */
  offset: number;
  /** Radius of the scull's loop round the buoy, metres. */
  radius: number;
}

/**
 * #1183 FR6 — the turn that fits both basins: full size (buoy 10 m out,
 * 5 m loop) where there is room, else scaled so the whole teardrop stays
 * within 3/4 of the room the smaller basin leaves.
 */
export const basinTurnFor = (basins: TerminusBasins | null): BasinTurnSize => {
  if (!basins) return { offset: BASIN_BUOY_OFFSET_M, radius: BASIN_TURN_RADIUS_M };
  const room = Math.max(0, Math.min(turnRoom(basins.start), turnRoom(basins.finish)));
  if (!(room > 0)) return { offset: BASIN_BUOY_OFFSET_M, radius: BASIN_TURN_RADIUS_M };
  return {
    offset: Math.min(BASIN_BUOY_OFFSET_M, room / 2),
    radius: Math.min(BASIN_TURN_RADIUS_M, room / 4),
  };
};

/** Where the basin's turning buoy sits: `offset` out along the outward
 *  direction from the terminus (the centre of the scull's loop). */
export const basinBuoyPosition = (basin: BasinFootprint, offset = BASIN_BUOY_OFFSET_M): Vec3 => {
  const t = basin.terminus ?? basin.center;
  const d = Math.min(offset, basin.radius);
  return vec3(
    t[0]! + Math.sin(basin.outwardAngle) * d,
    WATER_SURFACE_Y,
    t[2]! + Math.cos(basin.outwardAngle) * d,
  );
};

export interface BuildBasinDiscOptions {
  /** Rim subdivisions; default 32. */
  segments?: number | undefined;
}

export interface BasinDiscGeometry {
  /** Interleaved x,y,z: the centre, the `segments + 1` rim vertices, then
   *  the two diameter ends again for the closing triangle. */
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
  const vertexCount = rimVerts + 3; // centre + rim + the closing triangle's two ends
  const positions = new Float32Array(vertexCount * 3);
  const shore = new Float32Array(vertexCount * 2);

  positions[0] = basin.center[0]!;
  positions[1] = WATER_SURFACE_Y;
  positions[2] = basin.center[2]!;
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
    const x = basin.center[0]! + Math.sin(theta) * basin.radius;
    const z = basin.center[2]! + Math.cos(theta) * basin.radius;
    const o = (i + 1) * 3;
    positions[o] = x;
    positions[o + 1] = WATER_SURFACE_Y;
    positions[o + 2] = z;
    const s = (i + 1) * 2;
    // #1183 FR2 — the rim is the shore: 0 m to it, so the water shader's
    // `min(shore.x, shore.y)` foam band and near-bank tint run round the
    // basin as they do along the river's banks.
    shore[s] = 0;
    shore[s + 1] = basin.radius * 2;
  }

  // The fan, then one more triangle closing it across the diameter: centre
  // and the two diameter ends. At rest the three are in line and it has no
  // area. The water's vertex shader lifts each vertex by its own wave height,
  // which takes the centre off the strip's straight end row; this triangle
  // fills the slit that opens there, which otherwise shows the ground plane
  // as a grass band across the river (maintainer, 12 Dec). Its two ends are copies
  // of the rim's, same place, carrying the strip's shore convention, (0, w)
  // and (w, 0): along the diameter it then reads as the strip's end row does,
  // open water in the middle, not a line of shore foam.
  const width = basin.radius * 2;
  const endA = rimVerts + 1;
  const endB = rimVerts + 2;
  positions.copyWithin(endA * 3, 3, 6);
  positions.copyWithin(endB * 3, rimVerts * 3, rimVerts * 3 + 3);
  shore[endA * 2] = 0;
  shore[endA * 2 + 1] = width;
  shore[endB * 2] = width;
  shore[endB * 2 + 1] = 0;
  const indices = new Uint16Array((segments + 1) * 3);
  for (let i = 0; i < segments; i += 1) {
    const o = i * 3;
    indices[o] = 0;
    indices[o + 1] = i + 1;
    indices[o + 2] = i + 2;
  }
  const close = segments * 3;
  indices[close] = 0;
  indices[close + 1] = endB;
  indices[close + 2] = endA;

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
  options: BasinsForCurveOptions & { segments?: number } = {},
): WaterStripGeometry => {
  const basins = basinsForCurve(curve, options);
  if (!basins) return strip;
  const startDisc = buildBasinDisc(basins.start, { segments: options.segments });
  const finishDisc = buildBasinDisc(basins.finish, { segments: options.segments });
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
    indices[strip.indices.length + i] = startDisc.indices[i]! + stripVerts;
  }
  const base = strip.indices.length + startDisc.indices.length;
  const finishOffset = stripVerts + startVerts;
  for (let i = 0; i < finishDisc.indices.length; i += 1) {
    indices[base + i] = finishDisc.indices[i]! + finishOffset;
  }
  return { positions, shore, indices };
};
