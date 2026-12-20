/// <reference types="@webgpu/types" />

import {
  buildPolygonWater,
  clipPolygonToDisc,
  type PolygonWithHoles,
  type Vec2XZ,
} from '../plan/waterPolygon';
import { createWaterSurfacePass, type WaterPass, type WaterSurfaceOptions } from './water';

/**
 * Polygon-water pass (#493 Phase 3b / FR4). Draws the OSM polygon water
 * at `WATER_SURFACE_Y` through `createWaterSurfacePass`, the strip's own
 * pipeline (`water.wgsl` and every snippet it needs), so colour, waves,
 * wake, shadows and reflections are identical — only the geometry differs.
 *
 * Takes a projected set of polygon-with-holes in **scene XZ** (metres);
 * the engine's rideScene handles the lat/lng → local-frame projection
 * before constructing this pass. Each polygon is clipped against a
 * view-radius disc centred on the follow boat (FR7 / D8c) and then
 * ear-clipped into triangles. The clip + tessellation runs at
 * construction time; a Phase 3b follow-up will rebuild the geometry
 * each frame as the disc centre moves.
 */
export interface WaterPolygonPassOptions extends WaterSurfaceOptions {
  /** Polygons in scene XZ, already projected and tier-simplified. */
  polygons: PolygonWithHoles[];
  /** Centre of the view-radius disc in scene XZ. Defaults to origin. */
  discCentre?: Vec2XZ;
  /** View-radius for the disc clip; use `DEFAULT_MAX_DISTANCE` or similar. */
  discRadius?: number;
}

/** Join every polygon's tessellated mesh into one position / index buffer. */
function tessellateAll(
  polygons: PolygonWithHoles[],
  discCentre?: Vec2XZ,
  discRadius?: number,
): { positions: Float32Array; indices: Uint32Array; triangleCount: number } {
  const positionChunks: Float32Array[] = [];
  const indexChunks: Uint32Array[] = [];
  let vertexOffset = 0;
  let triangleCount = 0;

  for (const polygon of polygons) {
    let outer = polygon.outer;
    let holes = polygon.holes;
    if (discCentre && discRadius !== undefined && discRadius > 0) {
      outer = clipPolygonToDisc(outer, discCentre.x, discCentre.z, discRadius);
      // Only keep holes whose ring is still (fully) inside the clipped
      // outer — a half-clipped hole lies outside and no longer bounds a
      // land-in-water area.
      holes = holes
        .map((h) => clipPolygonToDisc(h, discCentre.x, discCentre.z, discRadius))
        .filter((h) => h.length >= 3);
    }
    if (outer.length < 3) continue;

    const mesh = buildPolygonWater({ outer, holes });
    if (mesh.indices.length === 0) continue;

    positionChunks.push(mesh.positions);
    const offsetIndices = new Uint32Array(mesh.indices.length);
    for (let i = 0; i < mesh.indices.length; i++) {
      offsetIndices[i] = mesh.indices[i]! + vertexOffset;
    }
    indexChunks.push(offsetIndices);
    vertexOffset += mesh.positions.length / 3;
    triangleCount += mesh.indices.length / 3;
  }

  const totalPositions = positionChunks.reduce((n, c) => n + c.length, 0);
  const totalIndices = indexChunks.reduce((n, c) => n + c.length, 0);
  const positions = new Float32Array(totalPositions);
  const indices = new Uint32Array(totalIndices);
  let p = 0;
  let idx = 0;
  for (const c of positionChunks) {
    positions.set(c, p);
    p += c.length;
  }
  for (const c of indexChunks) {
    indices.set(c, idx);
    idx += c.length;
  }
  return { positions, indices, triangleCount };
}

/**
 * A lake's shore distance, the same at every vertex. The tessellation has no
 * interior vertices, so a per-vertex distance to the ring would read 0
 * everywhere and draw the shore foam and the mirrored-bank lip across the
 * whole lake. Lakes are still water: the strip's shore features stay off.
 */
export const POLYGON_SHORE_DISTANCE_M = 1000;

/** The (left, right) shore distances for `vertexCount` lake vertices. */
export const polygonShore = (vertexCount: number): Float32Array =>
  new Float32Array(vertexCount * 2).fill(POLYGON_SHORE_DISTANCE_M);

export const createWaterPolygonPass = async ({
  polygons,
  discCentre,
  discRadius,
  ...surface
}: WaterPolygonPassOptions): Promise<WaterPass | null> => {
  const mesh = tessellateAll(polygons, discCentre, discRadius);
  if (mesh.indices.length === 0) return null;
  return createWaterSurfacePass(
    surface,
    { positions: mesh.positions, shore: polygonShore(mesh.positions.length / 3), indices: mesh.indices },
    'water-polygon',
  );
};
