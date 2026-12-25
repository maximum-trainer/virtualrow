/// <reference types="@webgpu/types" />

/**
 * `taa` — temporal anti-aliasing (docs/graphics-roadmap.md, phase 1; the
 * resolve is `passes/taa.wgsl`). Wraps post-FX: `prepareFrame` jitters the
 * frame's projection by a sub-pixel Halton offset (after the CPU has culled
 * with the clean one) and writes the reprojection, and the wrapped pass
 * resolves into a history target, which post-FX then reads as its scene
 * (`setSceneSource`). Nothing else in the frame changes.
 */
import type { FrameContext, Pass } from './frameGraph';
import type { PostFxHandle, PostFxInputs } from './postFx';
import { renderPipelineAsync } from './pipelineAsync';
import { mat4, mat4Copy, mat4Invert, mat4Multiply, type Mat4 } from '../math/mat4';
import taaWgsl from '../passes/taa.wgsl?raw';

/** Frames in a jitter cycle: eight sample positions per pixel. */
export const TAA_JITTER_PHASES = 8;
/** This frame's share of the blend: the history is about ten frames deep. */
export const TAA_CURRENT_WEIGHT = 0.1;
/** A camera jump longer than this (a seek, a reset) starts the history over. */
export const TAA_RESET_JUMP_M = 4;
/**
 * `taa-sharpen` — strength of the clamped sharpen the composite applies after
 * the resolve (`composite.wgsl`). The blend of jittered frames softens a
 * still frame a little; this gives it back. Never in the history.
 */
export const TAA_SHARPEN = 0.5;

/** The composite's sharpen strength: only with `taa` and `taa-sharpen` both on. */
export const taaSharpen = (
  graphics: { readonly taa?: boolean; readonly 'taa-sharpen'?: boolean } | undefined,
): number => (graphics?.taa === true && graphics['taa-sharpen'] === true ? TAA_SHARPEN : 0);

const halton = (index: number, base: number): number => {
  let f = 1;
  let r = 0;
  let i = index;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
};

/** The sub-pixel offset of frame `index`, in pixels, each axis in (−½, ½). Halton (2, 3). */
export const haltonJitter = (index: number): [number, number] => {
  const i = (index % TAA_JITTER_PHASES) + 1;
  return [halton(i, 2) - 0.5, halton(i, 3) - 0.5];
};

/** Shift what `proj` draws by (`jx`, `jy`) pixels on a `width`×`height` target, in place. */
export const jitterProjection = (proj: Mat4, jx: number, jy: number, width: number, height: number): Mat4 => {
  // Clip x gains `proj[8] · z` and w is `−z`, so NDC moves by −proj[8]:
  // subtracting 2·jx / width moves it by +2·jx / width, i.e. jx pixels.
  proj[8] = proj[8]! - (2 * jx) / width;
  proj[9] = proj[9]! - (2 * jy) / height;
  return proj;
};

/**
 * Clip space of this frame → clip space of the last: `prev · curr⁻¹`, or null
 * if `curr` is singular. `inverse` is scratch for `curr⁻¹` (a per-frame
 * caller passes its own, so the frame builds no matrix, #736).
 */
export const reprojectionMatrix = (out: Mat4, prevViewProj: Mat4, currViewProj: Mat4, inverse: Mat4 = mat4()): Mat4 | null => {
  const inv = mat4Invert(inverse, currViewProj);
  return inv ? mat4Multiply(out, prevViewProj, inv) : null;
};

/** What `prepareFrame` reads and jitters: the frame uniforms' camera. */
export interface TaaFrame {
  view: Mat4;
  proj: Mat4;
  viewProj: Mat4;
  camPos: Float32Array;
}

export interface TaaPostFx extends PostFxHandle {
  /**
   * Jitter `frame.proj` / `frame.viewProj` for this frame and write the
   * reprojection; call after culling, before the frame uniforms are packed.
   * `reset` says the history starts over (first frame, resize, a jump).
   */
  prepareFrame(frame: TaaFrame, width: number, height: number): { reset: boolean };
}

/** Post-FX unchanged, for a tier or flag without TAA: `prepareFrame` does nothing. */
export const withoutTaa = (post: PostFxHandle): TaaPostFx =>
  Object.assign(post, { prepareFrame: () => ({ reset: false }) });

const UNIFORM_FLOATS = 20;

/** Wrap `post` with a TAA resolve that runs ahead of it. */
export const createTaa = (device: GPUDevice, sceneFormat: GPUTextureFormat, post: PostFxHandle): Promise<TaaPostFx> => {
  const module = device.createShaderModule({ label: 'taa', code: taaWgsl });
  return renderPipelineAsync(device, {
    label: 'taa',
    layout: 'auto',
    vertex: { module, entryPoint: 'vs_main' },
    fragment: { module, entryPoint: 'fs_main', targets: [{ format: sceneFormat }] },
    primitive: { topology: 'triangle-list' },
  }).then((pipeline) => {
    const uniforms = device.createBuffer({ label: 'taa', size: UNIFORM_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const sampler = device.createSampler({ label: 'taa-history', magFilter: 'linear', minFilter: 'linear' });
    const scratch = new Float32Array(new ArrayBuffer(UNIFORM_FLOATS * 4));
    const prevViewProj = mat4();
    const cleanViewProj = mat4();
    const reprojected = mat4();
    const inverse = mat4();
    const identity = mat4();
    const prevEye = new Float32Array(3);
    let history: GPUTexture[] = [];
    let historyViews: GPUTextureView[] = [];
    let binds: GPUBindGroup[] = [];
    let inputs: PostFxInputs | null = null;
    let frameIndex = 0;
    let current = 0;
    let fresh = true;

    const setInputs = (next: PostFxInputs): void => {
      for (const t of history) t.destroy();
      inputs = next;
      history = [0, 1].map((i) =>
        device.createTexture({
          label: `taa-history-${i}`,
          size: { width: next.width, height: next.height },
          format: sceneFormat,
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
        }),
      );
      historyViews = history.map((t) => t.createView());
      // binds[i] draws into history[i], reading history[1 − i].
      binds = [0, 1].map((i) =>
        device.createBindGroup({
          label: `taa-${i}`,
          layout: pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: next.sceneView },
            { binding: 1, resource: next.depthView },
            { binding: 2, resource: historyViews[1 - i]! },
            { binding: 3, resource: sampler },
            { binding: 4, resource: { buffer: uniforms } },
          ],
        }),
      );
      fresh = true;
      post.setInputs(next);
    };

    const prepareFrame = (frame: TaaFrame, width: number, height: number): { reset: boolean } => {
      const jump = Math.hypot(frame.camPos[0]! - prevEye[0]!, frame.camPos[1]! - prevEye[1]!, frame.camPos[2]! - prevEye[2]!);
      mat4Copy(cleanViewProj, frame.viewProj);
      const reproject = fresh || jump > TAA_RESET_JUMP_M ? null : reprojectionMatrix(reprojected, prevViewProj, cleanViewProj, inverse);
      const reset = reproject === null;
      scratch.set(reproject ?? identity, 0);
      scratch[16] = TAA_CURRENT_WEIGHT;
      scratch[17] = reset ? 1 : 0;
      scratch[18] = 1 / Math.max(1, width);
      scratch[19] = 1 / Math.max(1, height);
      device.queue.writeBuffer(uniforms, 0, scratch);
      mat4Copy(prevViewProj, cleanViewProj);
      prevEye.set(frame.camPos.subarray(0, 3));
      fresh = false;
      const [jx, jy] = haltonJitter(frameIndex);
      frameIndex += 1;
      jitterProjection(frame.proj, jx, jy, width, height);
      mat4Multiply(frame.viewProj, frame.proj, frame.view);
      return { reset };
    };

    const encode = (ctx: FrameContext): void => {
      const target = history[current];
      const bind = binds[current];
      if (inputs && target && bind) {
        const pass = ctx.encoder.beginRenderPass({
          label: 'taa',
          colorAttachments: [{ view: historyViews[current]!, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, bind);
        pass.draw(3);
        pass.end();
        // Post-FX reads the resolved frame from the history itself: no
        // full-screen copy back into the scene target (0.05-0.07 ms on the
        // phone shots, reports/gfx/copy1).
        post.setSceneSource(historyViews[current]!, current);
        current = 1 - current;
      } else {
        post.setSceneSource(null, 0);
      }
      post.pass.encode(ctx);
    };

    const dispose = (): void => {
      for (const t of history) t.destroy();
      history = [];
      uniforms.destroy();
      post.dispose();
    };

    const pass: Pass = { name: 'taa+postFx', encode, dispose };
    return {
      pass,
      setInputs,
      setExposureBias: (stops: number, shadowLift?: number) => post.setExposureBias(stops, shadowLift),
      // TAA chooses post-FX's scene itself, every frame.
      setSceneSource: () => undefined,
      dispose,
      get stats() {
        return post.stats;
      },
      prepareFrame,
    };
  });
};
