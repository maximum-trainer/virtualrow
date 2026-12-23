/// <reference types="@webgpu/types" />

import type { FrameContext } from '../engine/frameGraph';
import {
  buildPolygonWater,
  clipPolygonToDisc,
  polygonShoreDistances,
  refinePolygonWater,
  POLYGON_REFINE_MAX_EDGE_M,
  POLYGON_REFINE_MAX_TRIANGLES,
  type PolygonWithHoles,
  type Vec2XZ,
} from '../plan/waterPolygon';

import type { ShadowResources } from './bank';
import type { WaterPass } from './water';
import { createWaterBindings, createWaterPipeline } from './waterProgram';
import type { GraphicsFeatureFlags } from '../../scene/graphicsFeatures';

/**
 * Polygon-water pass (#493 Phase 3b / FR4). Draws the OSM polygon water
 * at `WATER_SURFACE_Y` using the same program and bindings as the
 * swept-ribbon water pass (`waterProgram.ts`, #1599), so colour, waves,
 * wake, shadow receive and reflections are identical — only the geometry
 * differs. Each vertex carries its distance to the nearest shore ring in
 * both shore channels (#1599 FR2), after the mesh is refined so the lake
 * has interior vertices.
 *
 * Takes a projected set of polygon-with-holes in **scene XZ** (metres);
 * the engine's rideScene handles the lat/lng → local-frame projection
 * before constructing this pass. Each polygon is clipped against a
 * view-radius disc centred on the follow boat (FR7 / D8c) and then
 * ear-clipped into triangles. The clip + tessellation runs at
 * construction time; a Phase 3b follow-up will rebuild the geometry
 * each frame as the disc centre moves.
 */
export interface WaterPolygonPassOptions {
  device: GPUDevice;
  format: GPUTextureFormat;
  frameUniforms: GPUBuffer;
  /** #730 VP-12 — the conditions lighting block (`packFrameLighting`). */
  lightingUniforms: GPUBuffer;
  /** #1599 FR3 — the water effects block (`packWaterFx`), shared with the strip. */
  fxUniforms: GPUBuffer;
  shadow: ShadowResources;
  /** Polygons in scene XZ, already projected and tier-simplified. */
  polygons: PolygonWithHoles[];
  /** Centre of the view-radius disc in scene XZ. Defaults to origin. */
  discCentre?: Vec2XZ;
  /** View-radius for the disc clip; use `DEFAULT_MAX_DISTANCE` or similar. */
  discRadius?: number;
  /**
   * #1599 FR2 — refined triangles allowed across all lakes
   * (`polygonRefineTriangleBudget` of the tier). Defaults to the ceiling.
   */
  refineMaxTriangles?: number;
  /** Graphics-overhaul flags (docs/graphics-roadmap.md); omitted = all off. */
  graphics?: GraphicsFeatureFlags | undefined;
}

/** Join every polygon's tessellated mesh into one position / index buffer. */
function tessellateAll(
  polygons: PolygonWithHoles[],
  discCentre?: Vec2XZ,
  discRadius?: number,
  refineMaxTriangles = POLYGON_REFINE_MAX_TRIANGLES,
): { positions: Float32Array; shore: Float32Array; indices: Uint32Array; triangleCount: number } {
  const positionChunks: Float32Array[] = [];
  const shoreChunks: Float32Array[] = [];
  const indexChunks: Uint32Array[] = [];
  let vertexOffset = 0;
  let triangleCount = 0;
  // Each lake gets an equal share of the tier's refinement budget.
  const perPolygonBudget = polygons.length > 0 ? Math.floor(refineMaxTriangles / polygons.length) : 0;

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

    const coarse = buildPolygonWater({ outer, holes });
    if (coarse.indices.length === 0) continue;
    const mesh = refinePolygonWater(coarse, POLYGON_REFINE_MAX_EDGE_M, perPolygonBudget);
    // #1599 FR2 — measured to the real shore (the unclipped rings), so a
    // disc-clip edge is open water, not a bank.
    const distances = polygonShoreDistances(mesh.positions, [polygon.outer, ...polygon.holes]);
    const shore = new Float32Array(distances.length * 2);
    for (let v = 0; v < distances.length; v++) {
      // #1601 — y < 0 marks a lake vertex: the shoreline field, where the
      // tier bakes one, gives the finer distance in the shader.
      shore[v * 2] = distances[v]!;
      shore[v * 2 + 1] = -1;
    }

    positionChunks.push(mesh.positions);
    shoreChunks.push(shore);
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
  const shore = new Float32Array((totalPositions / 3) * 2);
  let sh = 0;
  for (const c of shoreChunks) {
    shore.set(c, sh);
    sh += c.length;
  }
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
  return { positions, shore, indices, triangleCount };
}

export const createWaterPolygonPass = async ({
  device,
  format,
  frameUniforms,
  lightingUniforms,
  fxUniforms,
  shadow,
  polygons,
  discCentre,
  discRadius,
  refineMaxTriangles,
  graphics,
}: WaterPolygonPassOptions): Promise<WaterPass | null> => {
  const mesh = tessellateAll(polygons, discCentre, discRadius, refineMaxTriangles);
  if (mesh.indices.length === 0) return null;

  // #1599 FR1 / FR3 — the strip's program and bindings: fx (wake, glitter,
  // finish band) and the SSR capture, with 1×1 stand-ins until one binds.
  const pipeline = await createWaterPipeline(device, format, 'water-polygon', graphics);
  const bindings = createWaterBindings(device, pipeline, 'water-polygon', { frameUniforms, lightingUniforms, fxUniforms, shadow });

  const positionBuffer = device.createBuffer({
    label: 'water-polygon-pos',
    size: mesh.positions.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(positionBuffer, 0, mesh.positions as BufferSource);
  const shoreBuffer = device.createBuffer({
    label: 'water-polygon-shore',
    size: mesh.shore.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(shoreBuffer, 0, mesh.shore as BufferSource);
  const indexBuffer = device.createBuffer({
    label: 'water-polygon-idx',
    size: mesh.indices.byteLength,
    usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(indexBuffer, 0, mesh.indices as BufferSource);

  let disposed = false;
  return {
    setReflectionInputs(colour: GPUTextureView, depth: GPUTextureView) {
      bindings.setReflectionInputs(colour, depth);
    },
    setRippleInput(view: GPUTextureView) {
      bindings.setRippleInput(view);
    },
    setShoreField(view: GPUTextureView) {
      bindings.setShoreField(view);
    },
    setPanorama(view: GPUTextureView) {
      bindings.setPanorama(view);
    },
    setSpectrum(view: GPUTextureView) {
      bindings.setSpectrum(view);
    },
    footprint: { positions: mesh.positions, indices: mesh.indices },
    name: 'water-polygon',
    encode(ctx: FrameContext) {
      if (disposed) return;
      const pass = ctx.encoder.beginRenderPass({
        label: 'water-polygon',
        colorAttachments: [{ view: ctx.swapView, loadOp: 'load', storeOp: 'store' }],
        depthStencilAttachment: {
          view: ctx.depthView,
          depthLoadOp: 'load',
          depthStoreOp: 'store',
        },
      });
      pass.setPipeline(pipeline);
      bindings.apply(pass);
      pass.setVertexBuffer(0, positionBuffer);
      pass.setVertexBuffer(1, shoreBuffer);
      pass.setIndexBuffer(indexBuffer, 'uint32');
      pass.drawIndexed(mesh.indices.length);
      pass.end();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      bindings.dispose();
      positionBuffer.destroy();
      shoreBuffer.destroy();
      indexBuffer.destroy();
    },
  };
};
