/**
 * Water-strip geometry: a flat ribbon along the route curve, laterally
 * offset to each shore. Ports the shape of
 * `src/lib/scene/waterGeometry.ts` + `routeStripGeometry.ts` without
 * three. Each sample reads the curve's position and tangent, computes the
 * horizontal perpendicular (tangent × up), and places two vertices at
 * `point ± perp * side`. Side widths come from an optional per-progress
 * function so OSM enrichment can offset the strip asymmetrically; without
 * one, the strip is symmetric at `halfWidth`.
 *
 * With a null curve the strip falls back to a straight +Z ribbon so the
 * smoke pages that mount the engine without a route still have water.
 */

import { RouteCurve } from '../math/curve';
import { vec3, vec3Normalize, type Vec3 } from '../math/vec3';
import { stripSchedule } from './stripSchedule';

/** Half-width of the water when a route carries no edges. */
export const DEFAULT_WATER_HALF_WIDTH_M = 20;

/** Scene Y of the water surface, matching the pre-#542 port's constant. */
export const WATER_SURFACE_Y = -0.1;

export interface WaterStripGeometry {
  positions: Float32Array; // interleaved x,y,z
  /** #894 FR2 — per vertex, metres to the left bank and to the right bank. */
  shore: Float32Array;
  indices: Uint16Array;
}

/** Width on each side of the centreline at a given progress along the curve. */
export interface WaterEdges {
  left: number;
  right: number;
}

export interface BuildWaterStripOptions {
  /**
   * Per-side width at `progress`. Omitted → symmetric `halfWidth`. Used by
   * the shell to feed `routeEnrichmentService.getWaterEdgesSceneUnitsForProgress`
   * so the strip tracks measured OSM shore distances per segment.
   */
  edgesForProgress?: ((progress: number) => WaterEdges) | undefined;
  halfWidth?: number;
  /** Fallback length when `curve` is null (straight ribbon only). */
  length?: number;
  /** Vertex columns along the strip. ≥2. */
  divisions?: number;
}

const UP: Vec3 = vec3(0, 1, 0);

/**
 * Columns along the water strip when none are asked for: one per ≈10 m of
 * route (128 to 16 000), or 128 for the straight fallback ribbon.
 */
export const defaultStripDivisions = (curve: RouteCurve | null): number => (
  curve && curve.length >= 2
    ? Math.max(128, Math.min(16000, Math.ceil(curve.approximateLength(64) / 10)))
    : 128
);

export const buildWaterStrip = (
  curve: RouteCurve | null,
  options: BuildWaterStripOptions = {},
): WaterStripGeometry => {
  const halfWidth = options.halfWidth ?? DEFAULT_WATER_HALF_WIDTH_M;
  const length = options.length ?? 400;
  // Default divisions scale with the route's chord length so each strip
  // quad represents ≈10 m of route. Low division counts (the old 128) let a
  // sharp bend between two columns pull the straight-line strip quad off
  // the curve centre and read the boat as drifting onto the bank.
  // #745 FR4 — with no count asked for, a route's rows come from its detail
  // schedule: sparser on straights, denser on bends (`stripSchedule.ts`).
  const schedule = options.divisions === undefined && curve && curve.length >= 2 ? stripSchedule(curve) : null;
  const divisions = schedule ? schedule.length - 1 : Math.max(2, options.divisions ?? defaultStripDivisions(curve));
  const edgesForProgress = options.edgesForProgress
    ?? ((_t: number): WaterEdges => ({ left: halfWidth, right: halfWidth }));

  const vertexCount = divisions + 1;
  const positions = new Float32Array(vertexCount * 2 * 3);
  const shore = new Float32Array(vertexCount * 2 * 2);
  const setShore = (row: number, width: number): void => {
    shore[row * 4 + 1] = width;
    shore[row * 4 + 2] = width;
  };

  if (curve && curve.length >= 2) {
    const sample = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
    const perp = vec3();
    for (let i = 0; i <= divisions; i += 1) {
      const t = schedule ? schedule[i] : i / divisions;
      curve.sample(t!, sample);
      // Left-hand perpendicular = tangent × up, normalised.
      perp[0] = sample.tangent[1]! * UP[2]! - sample.tangent[2]! * UP[1]!;
      perp[1] = sample.tangent[2]! * UP[0]! - sample.tangent[0]! * UP[2]!;
      perp[2] = sample.tangent[0]! * UP[1]! - sample.tangent[1]! * UP[0]!;
      vec3Normalize(perp, perp);
      const { left, right } = edgesForProgress(t!);
      const o = i * 6;
      positions[o] = sample.position[0]! - perp[0] * left;
      positions[o + 1] = WATER_SURFACE_Y;
      positions[o + 2] = sample.position[2]! - perp[2] * left;
      positions[o + 3] = sample.position[0]! + perp[0] * right;
      positions[o + 4] = WATER_SURFACE_Y;
      positions[o + 5] = sample.position[2]! + perp[2] * right;
      setShore(i, left + right);
    }
  } else {
    // Straight-line fallback for smoke pages without a route.
    for (let i = 0; i <= divisions; i += 1) {
      const t = i / divisions;
      const z = -t * length;
      const { left, right } = edgesForProgress(t);
      const o = i * 6;
      positions[o] = -left;
      positions[o + 1] = WATER_SURFACE_Y;
      positions[o + 2] = z;
      positions[o + 3] = right;
      positions[o + 4] = WATER_SURFACE_Y;
      positions[o + 5] = z;
      setShore(i, left + right);
    }
  }

  // Triangle winding faces the sky (CCW when viewed from +Y). Mirrored
  // against the bank strip's convention — getting this wrong lights the
  // water from below under DoubleSide materials, which was #284.
  // uint16 is enough: 128 divisions × 2 verts × 6 indices = 1536, well under 65 535.
  const indices = new Uint16Array(divisions * 6);
  for (let i = 0; i < divisions; i += 1) {
    const base = i * 2;
    const o = i * 6;
    indices[o] = base;
    indices[o + 1] = base + 1;
    indices[o + 2] = base + 2;
    indices[o + 3] = base + 1;
    indices[o + 4] = base + 3;
    indices[o + 5] = base + 2;
  }

  return { positions, shore, indices };
};

/** `water-open-edges` — a side with no bank: as far from shore as a lake (`POLYGON_SHORE_DISTANCE_M`). */
export const OPEN_SHORE_DISTANCE_M = 1000;

/** `water-open-edges` — how far past a strip's edge the water is looked for, in metres. */
export const STRIP_OPEN_PROBE_M = 3;

/**
 * `water-open-edges` — the strip with a side opened wherever the water
 * carries on past its edge: on an out-and-back course the legs' strips
 * overlap, and a leg's bank edge (shore distance 0) ran through the other
 * leg's open water as a line of shore foam and mirrored bank. `isWater`
 * says whether a point is on the route's water; a row whose probe,
 * `STRIP_OPEN_PROBE_M` past an edge, lands on it has no bank on that side.
 * Returns the same positions and triangles with a new `shore`.
 */
export const openStripSides = (
  geom: WaterStripGeometry,
  isWater: (x: number, z: number) => boolean,
  probeM: number = STRIP_OPEN_PROBE_M,
): WaterStripGeometry => {
  const p = geom.positions;
  const shore = geom.shore.slice();
  const rows = Math.floor(p.length / 6);
  for (let row = 0; row < rows; row += 1) {
    const o = row * 6;
    const lx = p[o]!;
    const lz = p[o + 2]!;
    const rx = p[o + 3]!;
    const rz = p[o + 5]!;
    const width = Math.hypot(rx - lx, rz - lz);
    if (width <= 0) continue;
    const ux = (rx - lx) / width;
    const uz = (rz - lz) / width;
    // Distance to the left bank sits at [0] and [2], to the right at [1] and [3].
    if (isWater(lx - ux * probeM, lz - uz * probeM)) {
      shore[row * 4] = OPEN_SHORE_DISTANCE_M;
      shore[row * 4 + 2] = OPEN_SHORE_DISTANCE_M;
    }
    if (isWater(rx + ux * probeM, rz + uz * probeM)) {
      shore[row * 4 + 1] = OPEN_SHORE_DISTANCE_M;
      shore[row * 4 + 3] = OPEN_SHORE_DISTANCE_M;
    }
  }
  return { positions: geom.positions, shore, indices: geom.indices };
};

/**
 * `water-skirt` — how far the strip reaches under each bank, metres. The bank
 * stands `BANK_LIFT_METRES` above the water, so a low camera looked through
 * the gap under its lip at the clear colour: a pale kerb along both shores.
 * A ray through that 0.1 m gap from a camera a metre up drops below the bank
 * within about a metre; 2 m covers the near shore, and further out the gap is
 * under a pixel.
 */
export const WATER_SKIRT_M = 2;

/**
 * `water-skirt` — the strip with each banked edge moved out under the bank by
 * `skirtM`. The shore distances move with it, so they stay linear across the
 * row and read 0 at the real waterline (negative under the bank, where the
 * bank hides the water). An open side (`openStripSides`) is skirted too, since
 * its probe can land on a neighbouring row's water where a bank still stands,
 * but keeps its open-water distance. Same triangles.
 */
export const skirtStrip = (geom: WaterStripGeometry, skirtM: number = WATER_SKIRT_M): WaterStripGeometry => {
  const positions = geom.positions.slice();
  const shore = geom.shore.slice();
  const rows = Math.floor(positions.length / 6);
  for (let row = 0; row < rows; row += 1) {
    const o = row * 6;
    const lx = positions[o]!;
    const lz = positions[o + 2]!;
    const rx = positions[o + 3]!;
    const rz = positions[o + 5]!;
    const width = Math.hypot(rx - lx, rz - lz);
    if (width <= 0) continue;
    const ux = (rx - lx) / width;
    const uz = (rz - lz) / width;
    // Distance to the left bank sits at [0] and [2], to the right at [1] and [3].
    const s = row * 4;
    const leftBanked = shore[s]! < OPEN_SHORE_DISTANCE_M;
    const rightBanked = shore[s + 3]! < OPEN_SHORE_DISTANCE_M;
    positions[o] = lx - ux * skirtM;
    positions[o + 2] = lz - uz * skirtM;
    positions[o + 3] = rx + ux * skirtM;
    positions[o + 5] = rz + uz * skirtM;
    if (leftBanked) {
      shore[s] = shore[s]! - skirtM;
      if (shore[s + 2]! < OPEN_SHORE_DISTANCE_M) shore[s + 2] = shore[s + 2]! + skirtM;
    }
    if (rightBanked) {
      shore[s + 3] = shore[s + 3]! - skirtM;
      if (shore[s + 1]! < OPEN_SHORE_DISTANCE_M) shore[s + 1] = shore[s + 1]! + skirtM;
    }
  }
  return { positions, shore, indices: geom.indices };
};
