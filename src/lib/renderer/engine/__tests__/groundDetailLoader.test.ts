// `ground-photo` — the detail map's loader (groundDetailLoader.ts) and the
// shared image fetch it borrows from buildingAtlasLoader.ts.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadGroundDetail, loadRockPhoto } from '../groundDetailLoader';
import { bitmapOf } from '../buildingAtlasLoader';
import { GROUND_DETAIL_PATH } from '../../../scenery/groundDetail';
import { ROCK_PHOTO_PATH } from '../../../scenery/rockPhoto';
import { makeMockDevice } from '../../__tests__/_mockWebGPU';

afterEach(() => vi.unstubAllGlobals());

describe('loadGroundDetail', () => {
  it('uploads the map as a linear, mipmapped texture', async () => {
    const device = makeMockDevice();
    const created: GPUTextureDescriptor[] = [];
    const real = device.createTexture.bind(device);
    device.createTexture = ((d: GPUTextureDescriptor) => { created.push(d); return real(d); }) as GPUDevice['createTexture'];
    const urls: string[] = [];
    const bitmap = (url: string) => { urls.push(url); return Promise.resolve({ width: 512, height: 512, close: () => undefined } as ImageBitmap); };
    const tex = await loadGroundDetail(device, bitmap);
    expect(tex).not.toBeNull();
    expect(urls[0]).toContain(GROUND_DETAIL_PATH);
    const own = created.find((d) => d.label === 'ground-detail')!;
    expect(own.format).toBe('rgba8unorm');
    expect(own.mipLevelCount).toBe(10);
  });

  it('is null when the image does not load', async () => {
    expect(await loadGroundDetail(makeMockDevice(), () => Promise.resolve(null))).toBeNull();
  });
});

describe('loadRockPhoto', () => {
  it('is one texture for the device, however many ask', async () => {
    const device = makeMockDevice();
    const bitmap = vi.fn((_url: string) => Promise.resolve({ width: 1024, height: 1024, close: () => undefined } as ImageBitmap));
    const [bank, kit] = await Promise.all([loadRockPhoto(device, bitmap), loadRockPhoto(device, bitmap)]);
    expect(bank).not.toBeNull();
    expect(kit).toBe(bank);
    expect(bitmap).toHaveBeenCalledTimes(1);
    expect(bitmap.mock.calls[0]![0]).toContain(ROCK_PHOTO_PATH);
  });

  it('is null when it does not load', async () => {
    expect(await loadRockPhoto(makeMockDevice(), () => Promise.reject(new Error('offline')))).toBeNull();
  });

  it('is asked for again after it did not load', async () => {
    const device = makeMockDevice();
    expect(await loadRockPhoto(device, () => Promise.resolve(null))).toBeNull();
    expect(await loadRockPhoto(device, () => Promise.resolve({ width: 1024, height: 1024, close: () => undefined } as ImageBitmap))).not.toBeNull();
  });
});

describe('bitmapOf (buildingAtlasLoader)', () => {
  it('is null without fetch, or when the response fails', async () => {
    vi.stubGlobal('fetch', undefined);
    expect(await bitmapOf('/x.png')).toBeNull();
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: false })));
    vi.stubGlobal('createImageBitmap', vi.fn());
    expect(await bitmapOf('/x.png')).toBeNull();
  });
});
