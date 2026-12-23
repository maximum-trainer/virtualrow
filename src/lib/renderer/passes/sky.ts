/// <reference types="@webgpu/types" />

import type { GraphicsFeatureFlags } from '../../scene/graphicsFeatures';
import type { FrameContext, Pass } from '../engine/frameGraph';
import skyWgsl from './sky.wgsl?raw';
import { GROUND_HAZE_START_M } from '../plan/groundPlane';
import { renderPipelineAsync } from '../engine/pipelineAsync';
import { sceneMultisample } from '../engine/msaa';
import { SKY_COLOUR_WGSL } from '../engine/shaderSnippets';
import { SKY_MODEL_FLOATS, SKY_MODEL_WGSL, packSkyModel, type SkyModelState } from '../plan/skyModel';

/** The WGSL constants the `sky-world` and `sky-sun-world` flags compile to in `sky.wgsl` and `clouds.wgsl`. */
export const skyFeatureWgsl = (graphics: GraphicsFeatureFlags | undefined): string =>
  `const SKY_WORLD: bool = ${graphics?.['sky-world'] === true};\n` +
  `const SKY_SUN_WORLD: bool = ${graphics?.['sky-sun-world'] === true};\n` +
  `const SKY_OFFCENTRE_RAY: bool = ${graphics?.['sky-offcentre-ray'] === true};\n`;

export interface SkyPassOptions {
  /** Graphics-overhaul flags (docs/graphics-roadmap.md); omitted = all off. */
  graphics?: GraphicsFeatureFlags | undefined;
  device: GPUDevice;
  format: GPUTextureFormat;
  frameUniforms: GPUBuffer;
  /** #730 VP-12 — the conditions lighting block (`packFrameLighting`). */
  lightingUniforms: GPUBuffer;
  /** #893 — the sky model block (`packSkyUniform`). */
  skyUniforms: GPUBuffer;
  /** Leave the sky model out where the ground hides the sky (`tierCaps.leanPasses`). */
  lean?: boolean;
}

/** #893 — `SkyModel` in `sky.wgsl`: the model's state, then on / exposure / clear share. */
export const SKY_UNIFORM_FLOATS = SKY_MODEL_FLOATS + 4;

export const createSkyUniformBuffer = (device: GPUDevice): GPUBuffer =>
  device.createBuffer({ label: 'sky-model', size: SKY_UNIFORM_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

/** Packs the sky model for the shader; `state` null draws the pre-#893 gradient. */
export const packSkyUniform = (
  out: Float32Array,
  state: SkyModelState | null,
  scale: number,
  clearSky: number,
): Float32Array => {
  if (state) packSkyModel(state, out);
  else out.fill(0, 0, SKY_MODEL_FLOATS);
  out[SKY_MODEL_FLOATS] = state ? 1 : 0;
  out[SKY_MODEL_FLOATS + 1] = scale;
  out[SKY_MODEL_FLOATS + 2] = clearSky;
  out[SKY_MODEL_FLOATS + 3] = 0;
  return out;
};

const MODEL_BRANCH = '  if (sky.params.x > 0.5) {\n';
const MODEL_RAY = 'let ray = skyRayAt(in.ndc);';

/**
 * The sky shader for `basic`, `low` and `medium`; `high` and `extra-high`
 * compile `sky.wgsl` untouched. Two differences:
 *
 * - The model's ray includes the off-centre shift the HUD's insets put in the
 *   projection. `viewRay(in.ndc)` leaves it out, which puts the model's
 *   horizon well above the drawn one, with a hard edge where its haze ends.
 * - The model is skipped below the horizon. Rays that meet the ground nearer
 *   than its haze starts are behind solid ground or water, about half the
 *   frame, so they return the plain gradient.
 */
export const leanSkyWgsl = (code: string): string => {
  const at = code.indexOf(MODEL_BRANCH);
  if (at < 0) throw new Error('leanSkyWgsl: sky.wgsl no longer branches on sky.params.x');
  if (!code.includes(MODEL_RAY)) throw new Error('leanSkyWgsl: sky.wgsl no longer takes its ray from skyRayAt(in.ndc)');
  const cut = `  let skyRay = viewRay(in.ndc + vec2<f32>(frame.proj[2][0], frame.proj[2][1]));
  if (skyRay.y < -(max(frame.camPos.y, 0.0) + 1.0) / ${GROUND_HAZE_START_M.toFixed(1)}) {
    return vec4<f32>(col, 1.0);
  }
`;
  return code.slice(0, at) + cut + code.slice(at).replace(MODEL_RAY, 'let ray = skyRay;');
};

export const createSkyPass = async ({ device, format, frameUniforms, lightingUniforms, skyUniforms, graphics, lean = false }: SkyPassOptions): Promise<Pass> => {
  const code = skyFeatureWgsl(graphics) + SKY_COLOUR_WGSL + SKY_MODEL_WGSL + skyWgsl;
  const module = device.createShaderModule({ label: 'sky', code: lean ? leanSkyWgsl(code) : code });
  const pipeline = await renderPipelineAsync(device, {
    multisample: sceneMultisample(device),
    label: 'sky',
    layout: 'auto',
    vertex: { module, entryPoint: 'vs_main' },
    fragment: { module, entryPoint: 'fs_main', targets: [{ format }] },
    primitive: { topology: 'triangle-list' },
    // The sky clears depth; subsequent passes compare against it.
    depthStencil: {
      depthWriteEnabled: false,
      depthCompare: 'always',
      format: 'depth32float',
    },
  });
  const bindGroup = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: frameUniforms } },
      { binding: 1, resource: { buffer: lightingUniforms } },
      { binding: 2, resource: { buffer: skyUniforms } },
    ],
  });

  let disposed = false;
  return {
    name: 'sky',
    encode(ctx: FrameContext) {
      if (disposed) return;
      const pass = ctx.encoder.beginRenderPass({
        label: 'sky',
        colorAttachments: [
          {
            view: ctx.swapView,
            loadOp: 'clear',
            storeOp: 'store',
            clearValue: { r: 0.78, g: 0.86, b: 0.95, a: 1 },
          },
        ],
        depthStencilAttachment: {
          view: ctx.depthView,
          depthLoadOp: 'clear',
          depthStoreOp: 'store',
          depthClearValue: 1.0,
        },
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.draw(3, 1, 0, 0);
      pass.end();
      ctx.colorCleared = true;
      ctx.depthCleared = true;
    },
    dispose() {
      disposed = true;
    },
  };
};
