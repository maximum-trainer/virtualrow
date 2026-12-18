/**
 * #1578 — copy one presented frame out of the GPU for the row's screenshot.
 *
 * Same route as the test-only pixel probe (#807): the next frame copies its
 * swap-chain texture into a mappable buffer. That needs the canvas configured
 * with COPY_SRC, which the ride now always asks for. A WebGPU canvas read
 * through `toBlob`/`drawImage` comes back black on Windows + NVIDIA (#808),
 * so the GPU copy is the one path that works everywhere.
 *
 * Nothing is allocated until a grab is requested; one buffer per grab,
 * destroyed once read. Never on the per-frame hot path otherwise.
 */
import { alignedBytesPerRow } from './pixelProbe';

/** A frame's raw texels: 4 bytes each, rows padded to `bytesPerRow`. */
export interface GrabbedFrame {
  readonly width: number;
  readonly height: number;
  readonly bytesPerRow: number;
  /** True for `bgra8unorm` (blue first), the usual swap-chain format. */
  readonly bgra: boolean;
  readonly bytes: Uint8Array;
}

export interface FrameGrab {
  readonly pending: boolean;
  /** Resolves with the next captured frame, or null if the copy fails. */
  request(): Promise<GrabbedFrame | null>;
  /** Called by the frame with its output texture, after the frame's submit. */
  capture(texture: GPUTexture): void;
  /** Settles once the grab in flight has been read; null when none is. */
  settled(): Promise<void> | null;
}

export const createFrameGrab = (device: GPUDevice): FrameGrab => {
  let waiting: ((frame: GrabbedFrame | null) => void) | null = null;
  let inFlight: Promise<void> | null = null;
  return {
    get pending() {
      return waiting !== null;
    },
    request() {
      return new Promise<GrabbedFrame | null>((resolve) => {
        waiting?.(null);
        waiting = resolve;
      });
    },
    capture(texture) {
      const resolve = waiting;
      if (!resolve) return;
      waiting = null;
      const width = texture.width;
      const height = texture.height;
      const bytesPerRow = alignedBytesPerRow(width);
      const bgra = (texture.format ?? 'bgra8unorm').startsWith('bgra');
      let buffer: GPUBuffer | null = null;
      try {
        buffer = device.createBuffer({
          label: 'frame-grab',
          size: bytesPerRow * height,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        });
        const encoder = device.createCommandEncoder({ label: 'frame-grab' });
        encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow, rowsPerImage: height }, { width, height });
        device.queue.submit([encoder.finish()]);
      } catch {
        buffer?.destroy();
        resolve(null);
        return;
      }
      const target = buffer;
      inFlight = target
        .mapAsync(GPUMapMode.READ)
        .then(() => {
          const bytes = new Uint8Array(target.getMappedRange().slice(0));
          target.unmap();
          resolve({ width, height, bytesPerRow, bgra, bytes });
        })
        .catch(() => resolve(null))
        .finally(() => {
          target.destroy();
          inFlight = null;
        });
    },
    settled() {
      return inFlight;
    },
  };
};
