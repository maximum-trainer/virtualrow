/**
 * Puddle decals pass (#1164, follow-up to #1129 FR4). One instanced
 * draw over the shared puddle pool: a flat ring per particle that
 * expands and fades on the water for ~6 s after each extraction.
 */

/// <reference types="@webgpu/types" />

import type { FrameContext, Pass } from '../engine/frameGraph';
import type { PuddleDecalState } from '../engine/puddleDecals';
import puddleWgsl from './puddleDecals.wgsl?raw';
import { renderPipelineAsync } from '../engine/pipelineAsync';
import { sceneMultisample } from '../engine/msaa';
import type { GraphicsFeatureFlags } from '../../scene/graphicsFeatures';

/** `wake-natural` — puddles as soft swirls instead of white rings. */
export const puddleFeatureWgsl = (graphics: GraphicsFeatureFlags | undefined): string =>
  `const PUDDLE_NATURAL: bool = ${graphics?.['wake-natural'] === true};\n`;

export interface PuddleDecalsPassOptions {
  device: GPUDevice;
  format: GPUTextureFormat;
  frameUniforms: GPUBuffer;
  state: PuddleDecalState;
  graphics?: GraphicsFeatureFlags | undefined;
}

export const createPuddleDecalsPass = async ({
  device,
  format,
  frameUniforms,
  state,
  graphics,
}: PuddleDecalsPassOptions): Promise<Pass> => {
  const module = device.createShaderModule({ label: 'puddle-decals', code: puddleFeatureWgsl(graphics) + puddleWgsl });
  const pipeline = await renderPipelineAsync(device, {
    multisample: sceneMultisample(device),
    label: 'puddle-decals',
    layout: 'auto',
    vertex: { module, entryPoint: 'vs_main' },
    fragment: {
      module,
      entryPoint: 'fs_main',
      targets: [
        {
          format,
          blend: {
            // Pre-multiplied alpha, same as the oar-splash pass.
            color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          },
        },
      ],
    },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: {
      depthWriteEnabled: false,
      depthCompare: 'less-equal',
      format: 'depth32float',
    },
  });

  const particleBuffer = device.createBuffer({
    label: 'puddle-decals-particles',
    size: state.pool.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  const bindGroup0 = device.createBindGroup({
    label: 'puddle-decals-frame',
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: frameUniforms } }],
  });
  const bindGroup2 = device.createBindGroup({
    label: 'puddle-decals-particles',
    layout: pipeline.getBindGroupLayout(2),
    entries: [{ binding: 0, resource: { buffer: particleBuffer } }],
  });

  const instanceCount = state.size;
  const vertsPerInstance = 6;
  let disposed = false;

  return {
    name: 'puddle-decals',
    encode(ctx: FrameContext) {
      if (disposed) return;
      device.queue.writeBuffer(particleBuffer, 0, state.pool as BufferSource);
      const pass = ctx.encoder.beginRenderPass({
        label: 'puddle-decals',
        colorAttachments: [{ view: ctx.swapView, loadOp: 'load', storeOp: 'store' }],
        depthStencilAttachment: {
          view: ctx.depthView,
          depthLoadOp: 'load',
          depthStoreOp: 'store',
        },
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup0);
      pass.setBindGroup(2, bindGroup2);
      pass.draw(vertsPerInstance, instanceCount, 0, 0);
      pass.end();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      particleBuffer.destroy();
    },
  };
};
