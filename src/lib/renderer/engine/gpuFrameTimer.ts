/// <reference types="@webgpu/types" />
/**
 * #584 AC3 / FR3 — GPU-side frame time via the `timestamp-query` feature.
 *
 * The engine already asks the adapter for `timestamp-query` when it has it
 * (device.ts), and `Rower3DFrameStats.gpuMs` has carried a `0` placeholder
 * since; this fills it. The device-encode time (`cpuMs`) is measured on the
 * CPU around the frame build in rideScene — useful, but it is not the time the
 * GPU spends. This timer reads the GPU clock at the start and end of the
 * frame's command stream and reports the delta.
 *
 * Mechanism: two zero-draw "bracket" render passes wrap the frame-graph's pass
 * loop inside the same command encoder. The first writes the GPU timestamp as
 * it *begins* (query index 0); the last writes it as it *ends* (index 1). The
 * GPU stamps each when its command stream reaches that point, so the delta
 * spans every pass between them. The brackets `load`/`store` their attachment
 * and draw nothing, so they never disturb the real passes' contents.
 *
 * Readback is one frame behind and never blocks: after submit we map the
 * resolved buffer asynchronously and update `gpuMs` when it resolves, skipping
 * any frame whose previous read is still in flight. When the adapter lacks the
 * feature {@link createGpuFrameTimer} returns `null` and the engine leaves
 * `gpuMs` at `0`, exactly as before — so this is inert on such hardware
 * (CI's SwiftShader among them).
 */

import { testSeamsEnabled } from '../../deployEnv';

/** Bytes per timestamp query result (u64 nanoseconds). */
const TIMESTAMP_BYTES = 8;
/** One timestamp at frame start, one at frame end. */
const QUERY_COUNT = 2;
/**
 * Gfx lab (docs/graphics-quality-lab.md): with per-pass timing, one more
 * stamp after each pass, up to this many passes a frame.
 */
const MAX_PASS_MARKS = 62;

/**
 * Per-pass timing is asked for by the lab through a test seam,
 * `window.__ROWER3D_PASS_TIMING = true` before the engine starts. Each mark
 * is an empty render pass, which a phone's tiler pays for: never on for a
 * rower.
 */
export const passTimingRequested = (): boolean => {
  const w: unknown = Reflect.get(globalThis, 'window');
  if (typeof w !== 'object' || w === null || !testSeamsEnabled(w)) return false;
  return Reflect.get(w, '__ROWER3D_PASS_TIMING') === true;
};

export interface GpuFrameTimer {
  /** Stamp the GPU clock at the start of the frame (query index 0). */
  writeBegin(encoder: GPUCommandEncoder, view: GPUTextureView): void;
  /** Stamp the GPU clock at the end of the frame (query index 1). */
  writeEnd(encoder: GPUCommandEncoder, view: GPUTextureView): void;
  /** Resolve the query set into the readback buffer. Call before submit. */
  resolve(encoder: GPUCommandEncoder): void;
  /** Kick the async readback. Call after submit; never blocks. */
  readback(): void;
  /** Most recently read GPU frame time in milliseconds (0 until the first read). */
  readonly gpuMs: number;
  /** Whether this timer stamps after each pass (`writeMark`). */
  readonly perPass: boolean;
  /** Per-pass timing: stamp the GPU clock after the pass `name`. A no-op without it. */
  writeMark(encoder: GPUCommandEncoder, view: GPUTextureView, name: string): void;
  /** Per-pass timing: each pass's GPU time in the last frame read, ms, by name. */
  readonly passMs: Readonly<Record<string, number>>;
  dispose(): void;
}

/**
 * Build a frame timer, or `null` when the device has no `timestamp-query`
 * feature (the engine then leaves `gpuMs` at 0).
 */
export const createGpuFrameTimer = (
  device: GPUDevice,
  opts: { perPass?: boolean } = { perPass: passTimingRequested() },
): GpuFrameTimer | null => {
  if (!device.features.has('timestamp-query')) return null;
  const perPass = opts.perPass === true;
  const capacity = perPass ? QUERY_COUNT + MAX_PASS_MARKS : QUERY_COUNT;
  // The next stamp's index this frame, the names of the marks written, and
  // the stamps resolved (and their names) for the frame being read back.
  let next = 1;
  let names: string[] = [];
  let used = QUERY_COUNT;
  let resolvedNames: string[] = [];
  let passMs: Record<string, number> = {};

  let disposed = false;
  // True while an async map is in flight; the readback buffer may not be
  // copied into while it is mapped, so both resolve() and readback() skip.
  let mapping = false;
  let gpuMs = 0;

  const querySet = device.createQuerySet({ type: 'timestamp', count: capacity });
  const resolveBuffer = device.createBuffer({
    label: 'gpu-frame-timer-resolve',
    size: TIMESTAMP_BYTES * capacity,
    usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
  });
  const readBuffer = device.createBuffer({
    label: 'gpu-frame-timer-read',
    size: TIMESTAMP_BYTES * capacity,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });

  const bracket = (
    encoder: GPUCommandEncoder,
    view: GPUTextureView,
    timestampWrites: GPURenderPassTimestampWrites,
  ): void => {
    // A render pass that draws nothing: it exists only to carry the timestamp
    // write. `load`/`store` leaves the attachment exactly as it was.
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view, loadOp: 'load', storeOp: 'store' }],
      timestampWrites,
    });
    pass.end();
  };

  return {
    writeBegin(encoder, view) {
      next = 1;
      names = [];
      if (!disposed) bracket(encoder, view, { querySet, beginningOfPassWriteIndex: 0 });
    },
    writeMark(encoder, view, name) {
      if (disposed || !perPass || next >= capacity - 1) return;
      names.push(name);
      bracket(encoder, view, { querySet, endOfPassWriteIndex: next });
      next += 1;
    },
    writeEnd(encoder, view) {
      used = next + 1;
      if (!disposed) bracket(encoder, view, { querySet, endOfPassWriteIndex: next });
    },
    resolve(encoder) {
      if (disposed || mapping) return;
      resolvedNames = names;
      encoder.resolveQuerySet(querySet, 0, used, resolveBuffer, 0);
      encoder.copyBufferToBuffer(
        resolveBuffer,
        0,
        readBuffer,
        0,
        TIMESTAMP_BYTES * used,
      );
    },
    readback() {
      if (disposed || mapping) return;
      mapping = true;
      readBuffer
        .mapAsync(GPUMapMode.READ)
        .then(() => {
          try {
            // Copy out before unmap; the mapped range is detached on unmap.
            const stamps = new BigUint64Array(readBuffer.getMappedRange().slice(0));
            const last = Math.min(used, stamps.length) - 1;
            const delta = stamps[last]! - stamps[0]!;
            // Timestamps are nanoseconds. Guard against a zero/negative delta
            // from an unwritten query or counter wrap.
            if (delta > 0n) gpuMs = Number(delta) / 1e6;
            if (perPass) {
              const byPass: Record<string, number> = {};
              resolvedNames.forEach((name, i) => {
                const step = stamps[i + 1]! - stamps[i]!;
                if (step >= 0n) byPass[name] = (byPass[name] ?? 0) + Number(step) / 1e6;
              });
              passMs = byPass;
            }
          } finally {
            readBuffer.unmap();
            mapping = false;
          }
        })
        .catch(() => {
          // A lost device rejects the map; drop this read and keep the last
          // good value rather than throwing into the frame loop.
          mapping = false;
        });
    },
    get gpuMs() {
      return gpuMs;
    },
    perPass,
    get passMs() {
      return passMs;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      querySet.destroy();
      resolveBuffer.destroy();
      readBuffer.destroy();
    },
  };
};
