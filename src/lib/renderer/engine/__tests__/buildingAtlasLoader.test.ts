// #1194 FR5 — the building material atlas: the four #846 albedo slices in the quadrants of one 2D texture.
import { describe, expect, it, vi } from 'vitest';
import { makeMockDevice } from '../../__tests__/_mockWebGPU';
import { loadBuildingAtlas, sliceOrigin } from '../buildingAtlasLoader';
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

describe('loadBuildingAtlas (#1194 FR5)', () => {
  it('lays slice s in quadrant (s mod 2, s div 2)', () => {
    expect([0, 1, 2, 3].map((s) => sliceOrigin(s, 512))).toEqual([
      { x: 0, y: 0 }, { x: 512, y: 0 }, { x: 0, y: 512 }, { x: 512, y: 512 },
    ]);
  });

  it('writes the four KTX2 albedo slices into one 1024² BC7 atlas, mips stopping at a whole block', async () => {
    const device = withBc();
    const decode = vi.fn(async () => ktx());
    const atlas = await loadBuildingAtlas(device, { decode, bitmap: async () => null });
    expect(atlas?.kind).toBe('ktx2');
    expect(decode).toHaveBeenCalledTimes(4);
    expect(decode).toHaveBeenCalledWith(expect.stringMatching(/assets\/buildings\/albedo-3\.ktx2$/));
    const [texture] = device.__log.createdTextures;
    expect(texture?.label).toBe('building-atlas-bc7');
    // 512 → 4 texels is eight mips; four slices of BC7 ≈ 1 MB at mip 0.
    expect(atlas!.bytes).toBeGreaterThanOrEqual(1024 * 1024);
    expect(atlas!.bytes).toBeLessThan(1024 * 1024 * 1.34);
  });

  it('falls back to the PNGs without BC7', async () => {
    const device = makeMockDevice();
    const bitmap = vi.fn(async () => ({ width: 512, height: 512, close() {} }) as unknown as ImageBitmap);
    const atlas = await loadBuildingAtlas(device, { decode: async () => null, bitmap });
    expect(atlas?.kind).toBe('png');
    expect(bitmap).toHaveBeenCalledTimes(4);
  });

  it('resolves null when a slice is missing, so buildings keep their flat colour', async () => {
    let n = 0;
    const bitmap = vi.fn(async () => (++n === 2 ? null : ({ width: 512, height: 512 }) as unknown as ImageBitmap));
    expect(await loadBuildingAtlas(makeMockDevice(), { decode: async () => null, bitmap })).toBeNull();
  });
});
