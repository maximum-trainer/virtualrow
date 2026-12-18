/**
 * #1578 — turn a frame copied off the GPU into a JPEG small enough to keep:
 * at most {@link MAX_SCREENSHOT_BYTES}, at most {@link MAX_SCREENSHOT_WIDTH}
 * px wide. Pure pixel work here; the browser's encoder does the JPEG.
 */

export const MAX_SCREENSHOT_BYTES = 400 * 1024;
export const MAX_SCREENSHOT_WIDTH = 1280;
const QUALITIES = [0.85, 0.75, 0.65, 0.5, 0.4] as const;

export interface RawFrame {
  readonly width: number;
  readonly height: number;
  readonly bytesPerRow: number;
  readonly bgra: boolean;
  readonly bytes: Uint8Array;
}

/**
 * Tightly packed RGBA, opaque, scaled down (box filter) so the width is at
 * most `maxWidth`. Strips the row padding `copyTextureToBuffer` adds and
 * swaps blue and red for a `bgra8unorm` frame.
 */
export function frameToRgba(
  frame: RawFrame,
  maxWidth = MAX_SCREENSHOT_WIDTH,
): { width: number; height: number; data: Uint8ClampedArray } {
  const step = Math.max(1, Math.ceil(frame.width / maxWidth));
  const width = Math.max(1, Math.floor(frame.width / step));
  const height = Math.max(1, Math.floor(frame.height / step));
  const data = new Uint8ClampedArray(width * height * 4);
  const r = frame.bgra ? 2 : 0;
  const b = frame.bgra ? 0 : 2;
  const area = step * step;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let dy = 0; dy < step; dy += 1) {
        const row = (y * step + dy) * frame.bytesPerRow;
        for (let dx = 0; dx < step; dx += 1) {
          const o = row + (x * step + dx) * 4;
          sr += frame.bytes[o + r] ?? 0;
          sg += frame.bytes[o + 1] ?? 0;
          sb += frame.bytes[o + b] ?? 0;
        }
      }
      const out = (y * width + x) * 4;
      data[out] = Math.round(sr / area);
      data[out + 1] = Math.round(sg / area);
      data[out + 2] = Math.round(sb / area);
      data[out + 3] = 255;
    }
  }
  return { width, height, data };
}

/** Encode with the browser, stepping quality down until it fits. */
export type JpegEncoder = (rgba: { width: number; height: number; data: Uint8ClampedArray }, quality: number) => Promise<Blob | null>;

export const browserJpegEncoder: JpegEncoder = (rgba, quality) => {
  if (typeof OffscreenCanvas === 'undefined' || typeof ImageData === 'undefined') return Promise.resolve(null);
  const canvas = new OffscreenCanvas(rgba.width, rgba.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.resolve(null);
  ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba.data), rgba.width, rgba.height), 0, 0);
  return canvas.convertToBlob({ type: 'image/jpeg', quality }).catch(() => null);
};

export function encodeFrameJpeg(frame: RawFrame, encode: JpegEncoder = browserJpegEncoder): Promise<Blob | null> {
  const rgba = frameToRgba(frame);
  const attempt = (i: number): Promise<Blob | null> => {
    const quality = QUALITIES[i];
    if (quality === undefined) return Promise.resolve(null);
    return encode(rgba, quality).then((blob) => {
      if (!blob) return null;
      return blob.size <= MAX_SCREENSHOT_BYTES ? blob : attempt(i + 1);
    });
  };
  return attempt(0);
}
