/// <reference types="@webgpu/types" />

import type { FrameContext, Pass } from '../engine/frameGraph';
import type { RouteCurve } from '../math/curve';
import {
  HORIZON_BLEND,
  HORIZON_HAZE_WGSL,
  SKY_COLOUR_WGSL,
  AERIAL_FOG_WGSL,
  WATER_SURFACE_WGSL,
  SAMPLE_SHADOW_WGSL,
  SHADOW_UNIFORMS_WGSL,
} from '../engine/shaderSnippets';
import { buildWaterStrip, type WaterEdges } from '../plan/waterStrip';
import { WATER_EFFECTS_WGSL, WAKE_TRAIL_POINTS, packWakeTrail, type WakeTrail } from '../plan/waterEffects';
import waterWgsl from './water.wgsl?raw';

import type { ShadowResources } from './bank';
import { renderPipelineAsync } from '../engine/pipelineAsync';
import { sceneMultisample } from '../engine/msaa';

export interface WaterPassOptions {
  device: GPUDevice;
  format: GPUTextureFormat;
  frameUniforms: GPUBuffer;
  /** #730 VP-12 — the conditions lighting block (`packFrameLighting`). */
  lightingUniforms: GPUBuffer;
  /** #894 — the water effects block (`packWaterFx`), written each frame. */
  fxUniforms: GPUBuffer;
  shadow: ShadowResources;
  /**
   * Route curve the water follows. Null → straight-line smoke fallback.
   */
  curve?: RouteCurve | null;
  /**
   * Per-progress shore widths (scene units). Omitted → symmetric fallback
   * (`halfWidth`), which is the pre-#549 behaviour.
   */
  edgesForProgress?: (progress: number) => WaterEdges;
}

/** #894 — `WaterFx` in `water.wgsl`: flags, then the wake trail. */
export const WATER_FX_FLOATS = 4 + WAKE_TRAIL_POINTS * 4;

export const createWaterFxBuffer = (device: GPUDevice): GPUBuffer =>
  device.createBuffer({ label: 'water-fx', size: WATER_FX_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

/** Packs the tier's water effects and the boat's wake trail into `out` (`WATER_FX_FLOATS` long). */
export const packWaterFx = (
  out: Float32Array,
  wake: boolean,
  glitter: boolean,
  trail: WakeTrail,
  now: number,
): Float32Array => {
  out[0] = wake ? 1 : 0;
  out[1] = glitter ? 1 : 0;
  out[2] = 0;
  out[3] = 0;
  packWakeTrail(trail, now, out, 4);
  return out;
};

export const createWaterPass = async ({
  device,
  format,
  frameUniforms,
  lightingUniforms,
  fxUniforms,
  shadow,
  curve = null,
  edgesForProgress,
}: WaterPassOptions): Promise<Pass> => {
  const code = SHADOW_UNIFORMS_WGSL + SAMPLE_SHADOW_WGSL + HORIZON_HAZE_WGSL + SKY_COLOUR_WGSL + AERIAL_FOG_WGSL + WATER_SURFACE_WGSL + WATER_EFFECTS_WGSL + waterWgsl;
  const module = device.createShaderModule({ label: 'water', code });
  const pipeline = await renderPipelineAsync(device, {
    multisample: sceneMultisample(device),
    label: 'water',
    layout: 'auto',
    vertex: {
      module,
      entryPoint: 'vs_main',
      buffers: [
        {
          arrayStride: 12,
          attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }],
        },
        {
          arrayStride: 8,
          attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x2' }],
        },
      ],
    },
    fragment: { module, entryPoint: 'fs_main', targets: [{ format, blend: HORIZON_BLEND }] },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: {
      depthWriteEnabled: true,
      depthCompare: 'less',
      format: 'depth32float',
    },
  });
  const bindGroup = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: frameUniforms } },
      { binding: 1, resource: { buffer: lightingUniforms } },
      { binding: 2, resource: { buffer: fxUniforms } },
    ],
  });
  const shadowBindGroup = device.createBindGroup({
    label: 'water-shadow',
    layout: pipeline.getBindGroupLayout(1),
    entries: [
      { binding: 0, resource: { buffer: shadow.uniforms } },
      { binding: 1, resource: shadow.atlasView },
      { binding: 2, resource: shadow.cmpSampler },
    ],
  });

  const geom = buildWaterStrip(curve, { edgesForProgress });
  const positionBuffer = device.createBuffer({
    label: 'water-pos',
    size: geom.positions.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(positionBuffer, 0, geom.positions as BufferSource);
  const shoreBuffer = device.createBuffer({
    label: 'water-shore',
    size: geom.shore.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(shoreBuffer, 0, geom.shore as BufferSource);
  const indexBuffer = device.createBuffer({
    label: 'water-idx',
    size: geom.indices.byteLength,
    usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(indexBuffer, 0, geom.indices as BufferSource);

  let disposed = false;
  return {
    name: 'water',
    encode(ctx: FrameContext) {
      if (disposed) return;
      const pass = ctx.encoder.beginRenderPass({
        label: 'water',
        colorAttachments: [
          {
            view: ctx.swapView,
            loadOp: 'load',
            storeOp: 'store',
          },
        ],
        depthStencilAttachment: {
          view: ctx.depthView,
          depthLoadOp: 'load',
          depthStoreOp: 'store',
        },
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.setBindGroup(1, shadowBindGroup);
      pass.setVertexBuffer(0, positionBuffer);
      pass.setVertexBuffer(1, shoreBuffer);
      pass.setIndexBuffer(indexBuffer, 'uint16');
      pass.drawIndexed(geom.indices.length);
      pass.end();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      positionBuffer.destroy();
      shoreBuffer.destroy();
      indexBuffer.destroy();
    },
  };
};
