import { describe, it, expect, vi } from 'vitest';
import { encodeFrameJpeg, frameToRgba, MAX_SCREENSHOT_BYTES } from '../lib/utils/frameJpeg';

// #1578 — a GPU frame copy becomes a small JPEG for the Strava post.

/** A 2x2 BGRA frame with rows padded to 16 bytes. */
const bgraFrame = () => {
  const bytesPerRow = 16;
  const bytes = new Uint8Array(bytesPerRow * 2).fill(9); // padding filler
  const put = (x: number, y: number, b: number, g: number, r: number) => bytes.set([b, g, r, 255], y * bytesPerRow + x * 4);
  put(0, 0, 10, 20, 30);
  put(1, 0, 40, 50, 60);
  put(0, 1, 70, 80, 90);
  put(1, 1, 100, 110, 120);
  return { width: 2, height: 2, bytesPerRow, bgra: true, bytes };
};

describe('frameToRgba', () => {
  it('strips row padding, swaps blue and red, and makes it opaque', () => {
    const { width, height, data } = frameToRgba(bgraFrame());
    expect([width, height]).toEqual([2, 2]);
    expect(Array.from(data)).toEqual([30, 20, 10, 255, 60, 50, 40, 255, 90, 80, 70, 255, 120, 110, 100, 255]);
  });

  it('box-filters down to the width cap', () => {
    const { width, height, data } = frameToRgba(bgraFrame(), 1);
    expect([width, height]).toEqual([1, 1]);
    expect(Array.from(data)).toEqual([75, 65, 55, 255]);
  });

  it('keeps an RGBA frame in order', () => {
    const frame = { ...bgraFrame(), bgra: false };
    expect(Array.from(frameToRgba(frame).data.slice(0, 4))).toEqual([10, 20, 30, 255]);
  });
});

describe('encodeFrameJpeg', () => {
  it('steps the quality down until the JPEG fits the cap', async () => {
    const encode = vi.fn(async (_rgba: unknown, quality: number) =>
      new Blob([new Uint8Array(quality > 0.7 ? MAX_SCREENSHOT_BYTES + 1 : 1000)]),
    );
    const blob = await encodeFrameJpeg(bgraFrame(), encode);
    expect(blob?.size).toBe(1000);
    expect(encode.mock.calls.map((c) => c[1])).toEqual([0.85, 0.75, 0.65]);
  });

  it('gives up (null) when nothing fits or the browser cannot encode', async () => {
    expect(await encodeFrameJpeg(bgraFrame(), async () => new Blob([new Uint8Array(MAX_SCREENSHOT_BYTES + 1)]))).toBeNull();
    expect(await encodeFrameJpeg(bgraFrame(), async () => null)).toBeNull();
  });
});
