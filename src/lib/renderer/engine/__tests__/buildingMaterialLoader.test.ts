import { describe, expect, it, vi } from 'vitest';
import { makeMockDevice } from '../../__tests__/_mockWebGPU';
import { createPlaceholderBuildingMaterials, loadBuildingMaterials } from '../buildingMaterialLoader';
import type { Ktx2Decoded } from '../textureLoader';

const ktx = (): Ktx2Decoded => ({
  width: 512,
  height: 512,
  levels: Array.from({ length: 10 }, (_, i) => new Uint8Array(Math.max(1, Math.ceil((512 >> i) / 4)) ** 2 * 16)),
});
const withBc = () => {
  const device = makeMockDevice();
  (device as unknown as { features: Set<string> }).features = new Set(['texture-compression-bc']);
  return device;
};

describe('loadBuildingMaterials (#846 FR1, FR2)', () => {
  it('uploads four KTX2 slices per map into BC7 texture arrays where the device has BC', async () => {
    const device = withBc();
    const decode = vi.fn(async () => ktx());
    const got = await loadBuildingMaterials(device, { decode, bitmap: async () => null, url: (p) => p });
    expect(got?.kind).toBe('ktx2');
    expect(decode).toHaveBeenCalledTimes(8);
    expect(decode).toHaveBeenCalledWith(expect.stringMatching(/assets\/buildings\/albedo-0\.ktx2$/));
    expect(decode).toHaveBeenCalledWith(expect.stringMatching(/assets\/buildings\/normal-3\.ktx2$/));
    // NFR2: 4 profiles x 2 maps x 512² BC7 at mip 0 is 2 MB; the mips add a third.
    expect(got!.bytes).toBeGreaterThanOrEqual(2 * 1024 * 1024);
    expect(got!.bytes).toBeLessThan(2 * 1024 * 1024 * 1.34);
    expect(device.__log.createdTextures.map((t) => t.label)).toEqual(['buildings-albedo-bc7', 'buildings-normal-bc7']);
  });

  it('falls back to the PNGs without BC7, and never decodes KTX2 there', async () => {
    const device = makeMockDevice();
    const decode = vi.fn(async () => ktx());
    const bitmap = vi.fn(async () => ({ width: 512, height: 512, close() {} }) as unknown as ImageBitmap);
    const got = await loadBuildingMaterials(device, { decode, bitmap, url: (p) => p });
    expect(got?.kind).toBe('png');
    expect(decode).not.toHaveBeenCalled();
    expect(bitmap).toHaveBeenCalledWith(expect.stringMatching(/assets\/buildings\/albedo-2\.png$/));
  });

  it('falls back to the PNGs when a KTX2 slice fails to decode', async () => {
    const device = withBc();
    let n = 0;
    const decode = vi.fn(async () => (++n === 3 ? null : ktx()));
    const bitmap = vi.fn(async () => ({ width: 512, height: 512 }) as unknown as ImageBitmap);
    expect((await loadBuildingMaterials(device, { decode, bitmap, url: (p) => p }))?.kind).toBe('png');
  });

  it('resolves null when nothing loads, so the placeholder stays', async () => {
    const device = makeMockDevice();
    expect(await loadBuildingMaterials(device, { decode: async () => null, bitmap: async () => null, url: (p) => p })).toBeNull();
  });

  it('has a flat placeholder of four layers per map', () => {
    const device = makeMockDevice();
    const p = createPlaceholderBuildingMaterials(device);
    expect(p.kind).toBe('placeholder');
    expect(device.__log.createdTextures.map((t) => t.label)).toEqual([
      'buildings-albedo-placeholder',
      'buildings-normal-placeholder',
    ]);
  });
});
