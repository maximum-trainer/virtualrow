/**
 * `upscale-sharp` — the last pass of the frame: the finished image, drawn at
 * the tier's pixel budget, upscaled to the canvas at the screen's own
 * pixels (`passes/upscale.wgsl`). Without it the canvas is the budget's size
 * and the browser stretches it bilinearly, which on a phone at dpr 2.6 is a
 * 2x stretch: the whole frame read soft (reports/gfx/fine1, blur1).
 */

/// <reference types="@webgpu/types" />

import type { FrameContext, Pass } from './frameGraph';
import upscaleWgsl from '../passes/upscale.wgsl?raw';
import { renderPipelineAsync } from './pipelineAsync';

/** How far the bicubic is pushed past the bilinear sample; held in the texel range anyway. */
export const UPSCALE_SHARPEN = 0.35;

export interface UpscalePass extends Pass {
  /** The finished frame at the budget size, and that size. */
  setSource(view: GPUTextureView, width: number, height: number): void;
  /** This frame's canvas view, written by the pass; null draws nothing (no upscale this frame). */
  setTarget(view: GPUTextureView | null): void;
}

export const createUpscalePass = (device: GPUDevice, format: GPUTextureFormat): Promise<UpscalePass> => {
  const module = device.createShaderModule({ label: 'upscale', code: upscaleWgsl });
  return renderPipelineAsync(device, {
    label: 'upscale',
    layout: 'auto',
    vertex: { module, entryPoint: 'vs_main' },
    fragment: { module, entryPoint: 'fs_main', targets: [{ format }] },
    primitive: { topology: 'triangle-list' },
  }).then((pipeline) => upscalePassFor(device, pipeline));
};

const upscalePassFor = (device: GPUDevice, pipeline: GPURenderPipeline): UpscalePass => {
  const sampler = device.createSampler({ label: 'upscale', magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
  const uniforms = device.createBuffer({ label: 'upscale-u', size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const scratch = new Float32Array(new ArrayBuffer(16));
  let bind: GPUBindGroup | null = null;
  let target: GPUTextureView | null = null;
  let disposed = false;
  return {
    name: 'upscale',
    setSource(view, width, height) {
      scratch[0] = width;
      scratch[1] = height;
      scratch[2] = UPSCALE_SHARPEN;
      device.queue.writeBuffer(uniforms, 0, scratch);
      bind = device.createBindGroup({
        label: 'upscale',
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: view },
          { binding: 1, resource: sampler },
          { binding: 2, resource: { buffer: uniforms } },
        ],
      });
    },
    setTarget(view) {
      target = view;
    },
    encode(ctx: FrameContext) {
      if (disposed || !bind || !target) return;
      const pass = ctx.encoder.beginRenderPass({
        label: 'upscale',
        colorAttachments: [{ view: target, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bind);
      pass.draw(3);
      pass.end();
    },
    dispose() {
      disposed = true;
      uniforms.destroy();
    },
  };
};
