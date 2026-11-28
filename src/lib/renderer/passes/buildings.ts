/**
 * Buildings render pass (#566 FR1-FR4). One pipeline, one draw per route:
 * the vertex shader synthesises the prism from `vertex_index` so no vertex
 * buffer binding is needed. The pool's centres + sizes buffers are read
 * as storage. Receives CSM via the shared `sampleShadow` snippet so a
 * `@group(1)` shadow bind group is required.
 */

/// <reference types="@webgpu/types" />

import type { FrameContext, Pass } from '../engine/frameGraph';
import {
  AERIAL_FOG_WGSL,
  HORIZON_HAZE_WGSL,
  lightingBindingWgsl,
  SAMPLE_SHADOW_WGSL,
  SHADOW_UNIFORMS_WGSL,
  SKY_COLOUR_WGSL,
} from '../engine/shaderSnippets';
import type { ShadowResources } from './bank';
import type { BuildingPool } from '../plan/buildings';
import { BUILDING_PALETTE_WGSL } from '../../scenery/buildingPalette';
import { BUILDING_MATERIAL_WGSL } from '../../scenery/buildingMaterials';
import { BUILDING_GEOMETRY_WGSL, BUILDING_VERTEX_COUNT } from '../../scenery/buildingGeometry';
import {
  createPlaceholderBuildingMaterials,
  loadBuildingMaterials,
  type BuildingMaterialKind,
  type BuildingMaterialLoaderDeps,
  type BuildingMaterialTextures,
} from '../engine/buildingMaterialLoader';
import { BUILDING_PARAMS_FLOATS, BUILDING_SURFACE_WGSL, packBuildingParams } from '../../scenery/buildingSurface';
import buildingsWgsl from './buildings.wgsl?raw';
import { renderPipelineAsync } from '../engine/pipelineAsync';
import { sceneMultisample } from '../engine/msaa';

/**
 * Vertices per instance (#846 FR10): walls, a hipped roof with eaves and a
 * soffit, or a flat roof with a parapet and coping (`buildingGeometry.ts`).
 */
export const BUILDINGS_VERTEX_COUNT = BUILDING_VERTEX_COUNT;

export interface BuildingsPassOptions {
  device: GPUDevice;
  format: GPUTextureFormat;
  frameUniforms: GPUBuffer;
  /** #725 FR6 — the conditions block, for the shared fog's horizon colour. */
  lightingUniforms: GPUBuffer;
  shadow: ShadowResources;
  pool: BuildingPool | null;
  /**
   * Telemetry sink — the engine writes `__ROWER3D_BUILDINGS` through the
   * same mutable bag the other passes use.
   */
  telemetry: { drawn: number; pool: number; triangles: number };
  /** #846 FR6 — draw the grime layer (tier `medium`+). */
  grime?: boolean;
  /** #846 FR2, D3-a — light with the normal maps (tier `medium`+). */
  normals?: boolean;
  /** #846 FR1 — fetch the material slices; off in tests that only need the pass shape. */
  loadMaterials?: boolean;
  materialDeps?: BuildingMaterialLoaderDeps;
  /** #846 FR1 — which material set is bound, once it has loaded. */
  onMaterials?: (kind: BuildingMaterialKind) => void;
}

export interface BuildingsPass extends Pass {
  readonly pool: BuildingPool | null;
  /** #846 FR9 — how lit the windows are (0 by day, 1 at the evening peak). */
  setWindowGlow(glow: number): void;
}

export const createBuildingsPass = async (opts: BuildingsPassOptions): Promise<BuildingsPass> => {
  const {
    device,
    format,
    frameUniforms,
    lightingUniforms,
    shadow,
    pool,
    telemetry,
    grime = false,
    normals = false,
    loadMaterials = true,
  } = opts;
  // #725 FR6 — the shared aerial fog, in the sky's horizon colour.
  const code = SHADOW_UNIFORMS_WGSL + SAMPLE_SHADOW_WGSL + lightingBindingWgsl(1) + SKY_COLOUR_WGSL + AERIAL_FOG_WGSL + HORIZON_HAZE_WGSL + BUILDING_PALETTE_WGSL + BUILDING_SURFACE_WGSL + BUILDING_MATERIAL_WGSL + BUILDING_GEOMETRY_WGSL + buildingsWgsl;
  const module = device.createShaderModule({ label: 'buildings', code });
  const pipeline = await renderPipelineAsync(device, {
    multisample: sceneMultisample(device),
    label: 'buildings',
    layout: 'auto',
    vertex: { module, entryPoint: 'vs_main' },
    fragment: { module, entryPoint: 'fs_main', targets: [{ format }] },
    primitive: { topology: 'triangle-list', cullMode: 'back', frontFace: 'ccw' },
    depthStencil: {
      depthWriteEnabled: true,
      depthCompare: 'less',
      format: 'depth32float',
    },
  });
  const frameBindGroup = device.createBindGroup({
    label: 'buildings-frame',
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: frameUniforms } },
      { binding: 1, resource: { buffer: lightingUniforms } },
    ],
  });
  const shadowBindGroup = device.createBindGroup({
    label: 'buildings-shadow',
    layout: pipeline.getBindGroupLayout(1),
    entries: [
      { binding: 0, resource: { buffer: shadow.uniforms } },
      { binding: 1, resource: shadow.atlasView },
      { binding: 2, resource: shadow.cmpSampler },
    ],
  });
  // #846 FR1/FR2 — the material slices, as two texture arrays. A flat
  // placeholder is bound until the KTX2 (or PNG) set has uploaded.
  let materials: BuildingMaterialTextures = createPlaceholderBuildingMaterials(device);
  const materialSampler = device.createSampler({
    label: 'buildings-material-sampler',
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
    maxAnisotropy: 8,
  });

  // #846 FR6/FR9 — (window glow, grime switch); the glow follows the hour.
  const params = packBuildingParams(0, grime, normals);
  const paramsBuffer = device.createBuffer({
    label: 'buildings-params',
    size: BUILDING_PARAMS_FLOATS * 4,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(paramsBuffer, 0, params as BufferSource);

  const makePoolBindGroup = (): GPUBindGroup | null =>
    pool
      ? device.createBindGroup({
          label: 'buildings-pool',
          layout: pipeline.getBindGroupLayout(2),
          entries: [
            { binding: 0, resource: { buffer: pool.centresBuffer } },
            { binding: 1, resource: { buffer: pool.sizesBuffer } },
            { binding: 2, resource: materials.albedo.createView({ dimension: '2d-array' }) },
            { binding: 3, resource: materialSampler },
            { binding: 4, resource: { buffer: paramsBuffer } },
            { binding: 5, resource: materials.normal.createView({ dimension: '2d-array' }) },
          ],
        })
      : null;
  let poolBindGroup = makePoolBindGroup();

  let disposed = false;
  if (pool && loadMaterials) {
    void loadBuildingMaterials(device, opts.materialDeps).then((loaded) => {
      if (!loaded) return;
      if (disposed) {
        loaded.albedo.destroy();
        loaded.normal.destroy();
        return;
      }
      materials.albedo.destroy();
      materials.normal.destroy();
      materials = loaded;
      poolBindGroup = makePoolBindGroup();
      opts.onMaterials?.(loaded.kind);
    });
  }
  return {
    name: 'buildings',
    pool,
    setWindowGlow(glow: number) {
      if (disposed) return;
      const next = Math.max(0, Math.min(1, glow));
      if (next === params[0]) return;
      packBuildingParams(next, grime, normals, params);
      device.queue.writeBuffer(paramsBuffer, 0, params as BufferSource);
    },
    encode(ctx: FrameContext) {
      if (disposed) return;
      if (!pool || !poolBindGroup || pool.instanceCount === 0) return;
      const pass = ctx.encoder.beginRenderPass({
        label: 'buildings',
        colorAttachments: [{ view: ctx.swapView, loadOp: 'load', storeOp: 'store' }],
        depthStencilAttachment: {
          view: ctx.depthView,
          depthLoadOp: 'load',
          depthStoreOp: 'store',
        },
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, frameBindGroup);
      pass.setBindGroup(1, shadowBindGroup);
      pass.setBindGroup(2, poolBindGroup);
      pass.draw(BUILDINGS_VERTEX_COUNT, pool.instanceCount, 0, 0);
      pass.end();
      telemetry.drawn = pool.instanceCount;
      telemetry.pool = pool.instanceCount;
      telemetry.triangles = (BUILDINGS_VERTEX_COUNT / 3) * pool.instanceCount;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      materials.albedo.destroy();
      materials.normal.destroy();
      paramsBuffer.destroy();
    },
  };
};
