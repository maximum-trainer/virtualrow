/**
 * #894 FR4 — copy the frame so far (colour and depth) for the water's
 * screen-space reflections, extra-high only. Runs just before the water
 * pass: one full-screen draw reads sample 0 of the scene colour and depth
 * (multisampled or not) and writes a single-sample colour and an r32float
 * depth the water samples (`WATER_SSR_WGSL`).
 */

/// <reference types="@webgpu/types" />

import type { FrameContext, Pass } from '../engine/frameGraph';
import { renderPipelineAsync } from '../engine/pipelineAsync';

export interface WaterSsrTargets {
  /** The scene colour the passes so far drew into (the MSAA target where there is one). */
  colour: GPUTexture;
  /** Its depth. */
  depth: GPUTexture;
  width: number;
  height: number;
}

export interface WaterSsrCapturePass extends Pass {
  /** (Re)point at the scene targets, and rebuild the outputs at their size. */
  setTargets(targets: WaterSsrTargets): void;
  /** The capture the water samples: colour, then depth. */
  readonly colourView: GPUTextureView;
  readonly depthView: GPUTextureView;
}

export const ssrCaptureWgsl = (multisampled: boolean): string => /* wgsl */ `
@group(0) @binding(0) var sceneColour: ${multisampled ? 'texture_multisampled_2d<f32>' : 'texture_2d<f32>'};
@group(0) @binding(1) var sceneDepth: ${multisampled ? 'texture_depth_multisampled_2d' : 'texture_depth_2d'};

struct Out {
  @location(0) colour: vec4<f32>,
  @location(1) depth: vec4<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  let x = f32((i << 1u) & 2u) * 2.0 - 1.0;
  let y = f32(i & 2u) * 2.0 - 1.0;
  return vec4<f32>(x, y, 0.0, 1.0);
}

@fragment
fn fs_main(@builtin(position) p: vec4<f32>) -> Out {
  let px = vec2<i32>(p.xy);
  var out: Out;
  out.colour = vec4<f32>(textureLoad(sceneColour, px, 0).rgb, 1.0);
  out.depth = vec4<f32>(textureLoad(sceneDepth, px, 0), 0.0, 0.0, 1.0);
  return out;
}
`;

export const createWaterSsrCapturePass = async (
  device: GPUDevice,
  format: GPUTextureFormat,
  multisampled: boolean,
  targets: WaterSsrTargets,
  onTargets?: (colourView: GPUTextureView, depthView: GPUTextureView) => void,
): Promise<WaterSsrCapturePass> => {
  const module = device.createShaderModule({ label: 'water-ssr-capture', code: ssrCaptureWgsl(multisampled) });
  const pipeline = await renderPipelineAsync(device, {
    label: 'water-ssr-capture',
    layout: 'auto',
    vertex: { module, entryPoint: 'vs_main' },
    fragment: { module, entryPoint: 'fs_main', targets: [{ format }, { format: 'r32float' }] },
    primitive: { topology: 'triangle-list' },
  });
  let colourOut: GPUTexture | null = null;
  let depthOut: GPUTexture | null = null;
  let colourView!: GPUTextureView;
  let depthView!: GPUTextureView;
  let bindGroup!: GPUBindGroup;

  const setTargets = (t: WaterSsrTargets): void => {
    colourOut?.destroy();
    depthOut?.destroy();
    const size = { width: Math.max(1, t.width), height: Math.max(1, t.height) };
    const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    colourOut = device.createTexture({ label: 'water-ssr-colour', size, format, usage });
    depthOut = device.createTexture({ label: 'water-ssr-depth', size, format: 'r32float', usage });
    colourView = colourOut.createView();
    depthView = depthOut.createView();
    bindGroup = device.createBindGroup({
      label: 'water-ssr-capture',
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: t.colour.createView() },
        { binding: 1, resource: t.depth.createView({ aspect: 'depth-only' }) },
      ],
    });
    onTargets?.(colourView, depthView);
  };
  setTargets(targets);

  let disposed = false;
  return {
    name: 'water-ssr-capture',
    setTargets,
    get colourView() {
      return colourView;
    },
    get depthView() {
      return depthView;
    },
    encode(ctx: FrameContext) {
      if (disposed) return;
      const pass = ctx.encoder.beginRenderPass({
        label: 'water-ssr-capture',
        colorAttachments: [
          { view: colourView, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } },
          { view: depthView, loadOp: 'clear', storeOp: 'store', clearValue: { r: 1, g: 0, b: 0, a: 1 } },
        ],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.draw(3);
      pass.end();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      colourOut?.destroy();
      depthOut?.destroy();
    },
  };
};
