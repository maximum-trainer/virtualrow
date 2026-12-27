/// <reference types="@webgpu/types" />

import type { FrameContext, Pass } from '../engine/frameGraph';
import cloudsWgsl from './clouds.wgsl?raw';
import type { GraphicsFeatureFlags } from '../../scene/graphicsFeatures';
import { SKY_COLOUR_WGSL, WORLD_CLOUDS_WGSL } from '../engine/shaderSnippets';
import { skyFeatureWgsl } from './sky';
import { renderPipelineAsync } from '../engine/pipelineAsync';
import { sceneMultisample } from '../engine/msaa';

export interface CloudsPassOptions {
  /** Graphics-overhaul flags (docs/graphics-roadmap.md); omitted = all off. */
  graphics?: GraphicsFeatureFlags | undefined;
  device: GPUDevice;
  format: GPUTextureFormat;
  frameUniforms: GPUBuffer;
  /** #730 VP-12 — the conditions lighting block (`packFrameLighting`). */
  lightingUniforms: GPUBuffer;
}

export const createCloudsPass = async ({
  device,
  format,
  frameUniforms,
  lightingUniforms,
  graphics,
}: CloudsPassOptions): Promise<Pass> => {
  // `sky-world` — the deck melts into the sky's horizon colour (SKY_COLOUR_WGSL).
  const module = device.createShaderModule({ label: 'clouds', code: skyFeatureWgsl(graphics) + SKY_COLOUR_WGSL + WORLD_CLOUDS_WGSL + cloudsWgsl });
  const pipeline = await renderPipelineAsync(device, {
    multisample: sceneMultisample(device),
    label: 'clouds',
    layout: 'auto',
    vertex: { module, entryPoint: 'vs_main' },
    fragment: {
      module,
      entryPoint: 'fs_main',
      targets: [
        {
          format,
          blend: {
            color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          },
        },
      ],
    },
    primitive: { topology: 'triangle-list' },
    depthStencil: {
      depthWriteEnabled: false,
      depthCompare: 'less-equal',
      format: 'depth32float',
    },
  });
  const bindGroup = device.createBindGroup({
    label: 'clouds-frame',
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: frameUniforms } },
      { binding: 1, resource: { buffer: lightingUniforms } },
    ],
  });
  let disposed = false;
  return {
    name: 'clouds',
    encode(ctx: FrameContext) {
      if (disposed) return;
      const pass = ctx.encoder.beginRenderPass({
        label: 'clouds',
        colorAttachments: [{ view: ctx.swapView, loadOp: 'load', storeOp: 'store' }],
        depthStencilAttachment: {
          view: ctx.depthView,
          depthLoadOp: 'load',
          depthStoreOp: 'store',
        },
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.draw(3, 1, 0, 0);
      pass.end();
    },
    dispose() {
      disposed = true;
    },
  };
};
