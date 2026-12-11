/**
 * The engine's render graph: an ordered list of `Pass`es, each handed a
 * `FrameContext` once per frame. D2-b of #550: flat and simple now, grows
 * into an explicit frame-graph in later phases without rewriting the three
 * passes landed in P2.
 *
 * The orchestrator does three things per frame:
 *   1. Update the `frame` uniform block (view/proj/time/sun/fog).
 *   2. Record every pass's commands into one command encoder.
 *   3. Submit exactly once.
 *
 * That "exactly once" is tested by P2-AC3 (device spy over `queue.submit`).
 */

/// <reference types="@webgpu/types" />

import type { Mat4 } from '../math/mat4';
import type { GpuFrameTimer } from './gpuFrameTimer';

/** Shared uniform block uploaded once per frame. */
export interface FrameUniforms {
  view: Mat4;
  proj: Mat4;
  viewProj: Mat4;
  camPos: Float32Array; // vec3
  sunDir: Float32Array; // vec3
  fog: Float32Array; // (nearDensity, farDensity, _, _)
  time: number;
  /** #567 "Animated cloud flow": a 2D wind vector in UV / second (world
   * stays zero on Y). Packed into the previously-pad slot after `time` so
   * the uniform-buffer size does not change. Optional — callers that don't
   * set it pack zero and the cloud shader reads a static sky. */
  wind?: Float32Array; // vec2 (x, z)
  /** #1146 FR1 — 0..1, the water state's breeze. */
  windStrength?: number;
  /** #1146 FR5 — the water state's slope scale on every wave train (1 = Flat). */
  waveScale?: number;
  /** #1146 FR5 — the water state's extra on the short trains (1 = Flat). */
  chopScale?: number;
}

export interface FrameContext {
  device: GPUDevice;
  encoder: GPUCommandEncoder;
  /**
   * The colour attachment lit passes render into. Before P8 this was the
   * swap-chain back-buffer directly; from P8 onwards it's an HDR offscreen
   * texture that `PostFxPass` reads and composites to `outputView`.
   */
  swapView: GPUTextureView;
  /** The actual swap-chain back-buffer `PostFxPass` writes to. */
  outputView: GPUTextureView;
  depthView: GPUTextureView;
  width: number;
  height: number;
  frame: FrameUniforms;
  /** How many colour clears the sky pass has already issued. */
  colorCleared: boolean;
  /** How many depth clears have been issued; the first pass sets `depthCleared`. */
  depthCleared: boolean;
}

export interface Pass {
  /** Name used in the frame-graph record (also appears in telemetry). */
  readonly name: string;
  /**
   * Record this pass's commands into the frame's encoder. May be a no-op
   * if the pass has no work this frame.
   */
  encode(ctx: FrameContext): void;
  /**
   * Optional: called once the frame's command buffer has been submitted,
   * e.g. to `mapAsync` a readback buffer the pass copied into (#737 FR4).
   */
  afterSubmit?(): void;
  /** Release GPU resources. Safe to call more than once. */
  dispose(): void;
}

export interface FrameGraph {
  readonly passes: readonly Pass[];
  run(
    device: GPUDevice,
    swapView: GPUTextureView,
    depthView: GPUTextureView,
    width: number,
    height: number,
    frame: FrameUniforms,
    outputView?: GPUTextureView,
  ): void;
  dispose(): void;
}

/**
 * @param timer optional GPU frame timer (#584 AC3). When present its bracket
 *   passes wrap the pass loop so `gpuMs` can be read back; `null`/omitted
 *   leaves the frame exactly as before.
 */
export const createFrameGraph = (passes: Pass[], timer?: GpuFrameTimer | null): FrameGraph => {
  let disposed = false;
  return {
    get passes() {
      return passes;
    },
    run(device, swapView, depthView, width, height, frame, outputView) {
      if (disposed) return;
      const encoder = device.createCommandEncoder({ label: 'engine-frame' });
      const ctx: FrameContext = {
        device,
        encoder,
        swapView,
        outputView: outputView ?? swapView,
        depthView,
        width,
        height,
        frame,
        colorCleared: false,
        depthCleared: false,
      };
      // #584 AC3: stamp the GPU clock before the first pass and after the last,
      // so the resolved delta is the whole frame's GPU time.
      timer?.writeBegin(encoder, swapView);
      for (const pass of passes) {
        pass.encode(ctx);
      }
      timer?.writeEnd(encoder, swapView);
      timer?.resolve(encoder);
      device.queue.submit([encoder.finish()]);
      timer?.readback();
      for (const pass of passes) pass.afterSubmit?.();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const pass of passes) pass.dispose();
    },
  };
};
