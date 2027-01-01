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
import { testSeamsEnabled } from '../../deployEnv';
import type { GpuFrameTimer } from './gpuFrameTimer';

/** Shared uniform block uploaded once per frame. */
export interface FrameUniforms {
  view: Mat4;
  proj: Mat4;
  viewProj: Mat4;
  camPos: Float32Array; // vec3
  sunDir: Float32Array; // vec3
  fog: Float32Array; // (nearDensity, farDensity, how far the land shows past its usual haze or 0, sky model)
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

/**
 * #1184 / #1146 — frames the engine lets the GPU queue hold before it skips
 * one. With vsync off (the laptop's free-running pacing run, 300–400 fps on a
 * 30 Hz panel) nothing else holds the CPU back, so the swap chain's present
 * queue filled about once a second and Chrome's GPU process blocked in
 * Present for 50–270 ms. At vsync it never triggers.
 *
 * Eight: Chrome reports `onSubmittedWorkDone` 16–20 ms after a frame's
 * submit, even when the GPU finished in 1–3 ms, so a small cap paces frames
 * on that report. Laptop sweep (13 Dec 2026, RTX 2070, low tier, free-run):
 * caps of 2–6 held p95 at ~20 ms. 8 gave p95 4.6–7.5 ms (uncapped: ~3.7 ms)
 * with no frame over 50 ms in four rows. At 10 and above, the Present-queue
 * hitches came back. The cap is there to stop a runaway queue, not to pace
 * frames.
 */
export const MAX_FRAMES_IN_FLIGHT = 8;
/**
 * #1184 — the cap while a burst starts. When the loop goes from drawing on
 * demand (or not at all) to drawing every frame, up to 8 frames reached the
 * GPU in ~30 ms, DXGI's present queue filled, and Present blocked for
 * ~250-490 ms on the 10th frame (laptop trace, 13 Dec 2026). The first
 * {@link WARM_UP_FRAMES} frames after a gap of {@link WARM_UP_GAP_MS} run at
 * this lower cap, so the queue fills gradually.
 */
export const WARM_UP_FRAMES_IN_FLIGHT = 2;
export const WARM_UP_FRAMES = 30;
export const WARM_UP_GAP_MS = 100;
/**
 * A frame whose `onSubmittedWorkDone` hasn't resolved after this long stops
 * counting, so a promise that never settles can't freeze the row.
 */
export const FRAME_IN_FLIGHT_TIMEOUT_MS = 250;

/**
 * Test seam (#1184): `window.__ROWER3D_MAX_FRAMES_IN_FLIGHT = n` overrides the
 * cap for a laptop sweep. 0 turns it off. Read each frame, test seams only.
 */
export const MAX_FRAMES_IN_FLIGHT_KEY = '__ROWER3D_MAX_FRAMES_IN_FLIGHT';
export const maxFramesInFlight = (win: unknown = globalThis.window): number => {
  if (!testSeamsEnabled(win)) return MAX_FRAMES_IN_FLIGHT;
  const v = (win as Record<string, unknown>)[MAX_FRAMES_IN_FLIGHT_KEY];
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : MAX_FRAMES_IN_FLIGHT;
};

/**
 * Test seam (gfx lab): `window.__ROWER3D_SKIP_PASSES = ['water', ...]` leaves
 * those passes out of every frame, to see which pass draws a stray shape.
 * Read each frame, test seams only; production never skips.
 */
export const SKIP_PASSES_KEY = '__ROWER3D_SKIP_PASSES';
export const skipsPass = (win: unknown, name: string): boolean => {
  if (!testSeamsEnabled(win) || typeof win !== 'object' || win === null) return false;
  const v: unknown = Reflect.get(win, SKIP_PASSES_KEY);
  return Array.isArray(v) && v.includes(name);
};

export interface FrameGraph {
  readonly passes: readonly Pass[];
  /**
   * True while {@link MAX_FRAMES_IN_FLIGHT} submitted frames are still on the
   * GPU (and the oldest is younger than {@link FRAME_IN_FLIGHT_TIMEOUT_MS}):
   * the caller should skip this frame rather than queue another.
   */
  busy(nowMs: number): boolean;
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
export const createFrameGraph = (
  passes: Pass[],
  timer?: GpuFrameTimer | null,
  clock: () => number = () => performance.now(),
): FrameGraph => {
  let disposed = false;
  // Submit times of the frames still on the GPU, oldest first.
  const inFlight: number[] = [];
  // Frames drawn since the last gap of WARM_UP_GAP_MS or more.
  let burstFrames = 0;
  let lastSubmitAt = -Infinity;
  const track = (device: GPUDevice): void => {
    const queue = device.queue as Partial<Pick<GPUQueue, 'onSubmittedWorkDone'>>;
    if (typeof queue.onSubmittedWorkDone !== 'function') return;
    const at = clock();
    burstFrames = at - lastSubmitAt >= WARM_UP_GAP_MS ? 1 : burstFrames + 1;
    lastSubmitAt = at;
    inFlight.push(at);
    const settle = (): void => {
      const i = inFlight.indexOf(at);
      if (i >= 0) inFlight.splice(i, 1);
    };
    queue.onSubmittedWorkDone.call(device.queue).then(settle, settle);
  };
  return {
    get passes() {
      return passes;
    },
    busy(nowMs) {
      // Drop frames that have outlived the timeout: they no longer hold a slot.
      while (inFlight.length > 0 && nowMs - inFlight[0]! > FRAME_IN_FLIGHT_TIMEOUT_MS) inFlight.shift();
      const full = maxFramesInFlight();
      if (full <= 0) return false;
      const warming = burstFrames < WARM_UP_FRAMES || nowMs - lastSubmitAt >= WARM_UP_GAP_MS;
      return inFlight.length >= (warming ? Math.min(full, WARM_UP_FRAMES_IN_FLIGHT) : full);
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
      const win = globalThis.window;
      for (const pass of passes) {
        if (skipsPass(win, pass.name)) continue;
        pass.encode(ctx);
        // Gfx lab: per-pass timing stamps after each pass (off for a rower).
        if (timer?.perPass) timer.writeMark(encoder, swapView, pass.name);
      }
      timer?.writeEnd(encoder, swapView);
      timer?.resolve(encoder);
      device.queue.submit([encoder.finish()]);
      track(device);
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
