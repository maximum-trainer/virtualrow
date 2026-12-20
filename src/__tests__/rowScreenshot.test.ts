import { describe, it, expect, beforeEach } from 'vitest';
import {
  __resetRowScreenshotForTests,
  captureRowScreenshot,
  rowScreenshotFor,
  setRowFrameSource,
} from '../lib/ui/rowScreenshot';

// #1578 — the end-of-row screenshot is grabbed from the live scene and kept by row.

const frame = { width: 1, height: 1, bytesPerRow: 256, bgra: true, bytes: new Uint8Array(256) };
const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' });

beforeEach(() => __resetRowScreenshotForTests());

describe('row screenshot', () => {
  it('grabs from the registered scene and keeps it for that row only', async () => {
    setRowFrameSource(async () => frame);
    captureRowScreenshot('row-1', async () => jpeg);
    expect(await rowScreenshotFor('row-1')).toBe(jpeg);
    expect(await rowScreenshotFor('row-2')).toBeNull();
  });

  it('has nothing when no scene is live, after unregistering, or when the grab fails', async () => {
    captureRowScreenshot('row-1', async () => jpeg);
    expect(await rowScreenshotFor('row-1')).toBeNull();

    const unregister = setRowFrameSource(async () => frame);
    unregister();
    captureRowScreenshot('row-2', async () => jpeg);
    expect(await rowScreenshotFor('row-2')).toBeNull();

    setRowFrameSource(async () => {
      throw new Error('device lost');
    });
    captureRowScreenshot('row-3', async () => jpeg);
    expect(await rowScreenshotFor('row-3')).toBeNull();
  });

  it('an old host unregistering does not remove a newer one', async () => {
    const unregisterOld = setRowFrameSource(async () => null);
    setRowFrameSource(async () => frame);
    unregisterOld();
    captureRowScreenshot('row-1', async () => jpeg);
    expect(await rowScreenshotFor('row-1')).toBe(jpeg);
  });
});
