import { describe, expect, it, vi } from 'vitest';
import { makeMockDevice } from '../../__tests__/_mockWebGPU';
import { loadKitAlbedo, resolveBeside } from '../kitTextureLoader';

const bc7 = () => ({ width: 4, height: 4, levels: [new Uint8Array(16)] });
const withBc = () => {
  const device = makeMockDevice();
  (device as unknown as { features: Set<string> }).features = new Set(['texture-compression-bc']);
  return device;
};
const bitmap = { width: 4, height: 4 } as unknown as ImageBitmap;

describe('loadKitAlbedo (#846 FR5)', () => {
  it('resolves a texture beside its GLB', () => {
    expect(resolveBeside('/virtualrow/app/assets/scenery/tier-d/d01.glb', 'wall_brick.ktx2')).toBe(
      '/virtualrow/app/assets/scenery/tier-d/wall_brick.ktx2',
    );
    expect(resolveBeside('/a/b.glb', '/abs/x.png')).toBe('/abs/x.png');
  });

  it('transcodes a KTX2 beside the GLB to BC7 where the device has it', async () => {
    const device = withBc();
    const decode = vi.fn(async () => bc7());
    const tex = await loadKitAlbedo(device, '/kit/house.glb', { uri: 'wall_brick.ktx2', mimeType: 'image/ktx2' }, { decode });
    expect(tex).not.toBeNull();
    expect(decode).toHaveBeenCalledWith('/kit/wall_brick.ktx2');
  });

  it('falls back to the sibling PNG without BC7', async () => {
    const device = makeMockDevice();
    const fromUrl = vi.fn(async () => bitmap);
    const tex = await loadKitAlbedo(device, '/kit/house.glb', { uri: 'wall_brick.ktx2' }, { bitmapFromUrl: fromUrl, decode: async () => bc7() });
    expect(tex).not.toBeNull();
    expect(fromUrl).toHaveBeenCalledWith('/kit/wall_brick.png');
  });

  it('decodes an embedded image from its bytes', async () => {
    const device = makeMockDevice();
    const fromBytes = vi.fn(async () => bitmap);
    const bytes = new Uint8Array([1, 2, 3]);
    expect(await loadKitAlbedo(device, '/kit/a.glb', { bytes, mimeType: 'image/png' }, { bitmapFromBytes: fromBytes })).not.toBeNull();
    expect(fromBytes).toHaveBeenCalledWith(bytes, 'image/png');
  });

  it('resolves null when nothing loads, so the mesh keeps its flat colour', async () => {
    const device = makeMockDevice();
    expect(await loadKitAlbedo(device, '/kit/a.glb', { uri: 'x.ktx2' }, { bitmapFromUrl: async () => null })).toBeNull();
  });
});
