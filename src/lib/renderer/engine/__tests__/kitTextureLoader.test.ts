import { describe, expect, it, vi } from 'vitest';
import { makeMockDevice } from '../../__tests__/_mockWebGPU';
import { createKitAlbedoCache, loadKitAlbedo, resolveBeside, withLeafPhotoAtlas } from '../kitTextureLoader';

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

describe('createKitAlbedoCache (foliage-cards: one leaf atlas for every species)', () => {
  const tex = (label: string) => ({ label }) as unknown as GPUTexture;

  it('loads an image two models share once, by the URL it resolves to', async () => {
    const load = vi.fn(async () => tex('bark'));
    const cache = createKitAlbedoCache(load);
    const a = await cache.load('/kit/tier-e/e01.glb', { uri: '../flora/bark.ktx2' });
    const b = await cache.load('/kit/tier-e-cards/e04.glb', { uri: '../flora/bark.ktx2' });
    expect(a).toBe(b);
    expect(load).toHaveBeenCalledTimes(1);
    expect(cache.textures()).toEqual([a]);
  });

  it('keeps different images apart, and never shares an embedded one', async () => {
    const load = vi.fn(async (_url: string, ref: { uri?: string }) => tex(ref.uri ?? 'embedded'));
    const cache = createKitAlbedoCache(load);
    await cache.load('/kit/a.glb', { uri: 'x.png' });
    await cache.load('/kit/a.glb', { uri: 'y.png' });
    const bytes = new Uint8Array([1]);
    const e1 = await cache.load('/kit/a.glb', { bytes });
    const e2 = await cache.load('/kit/b.glb', { bytes });
    expect(e1).not.toBe(e2);
    expect(load).toHaveBeenCalledTimes(4);
    expect(cache.textures()).toHaveLength(4);
  });

  it('lists only the textures that loaded, each once, for the scene to destroy', async () => {
    const cache = createKitAlbedoCache(async (_url, ref) => (ref.uri === 'missing.png' ? null : tex('ok')));
    expect(await cache.load('/kit/a.glb', { uri: 'missing.png' })).toBeNull();
    await cache.load('/kit/a.glb', { uri: 'ok.png' });
    await cache.load('/kit/b.glb', { uri: '../kit/ok.png' });
    expect(cache.textures()).toHaveLength(1);
  });
});

// `leaf-photo` — the card trees' leaf atlas swapped for the one stamped with
// photographed leaves; every other image left as it is.
describe('withLeafPhotoAtlas', () => {
  it('points the leaf-card atlas at its photo twin, and nothing else', () => {
    expect(withLeafPhotoAtlas({ uri: '../leaf-cards.png', mimeType: 'image/png' })).toEqual({ uri: '../leaf-cards-photo.png', mimeType: 'image/png' });
    const bark = { uri: '../bark/deciduous.png' };
    expect(withLeafPhotoAtlas(bark)).toBe(bark);
    const embedded = { bytes: new Uint8Array([1]) };
    expect(withLeafPhotoAtlas(embedded)).toBe(embedded);
  });
});

describe('decoding a card texture', () => {
  it('asks for the colours unpremultiplied, so clear texels do not blacken the mips', async () => {
    const create = vi.fn(async () => bitmap);
    vi.stubGlobal('createImageBitmap', create);
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => new Blob([]) })));
    try {
      await loadKitAlbedo(makeMockDevice(), '/flora/tree.glb', { uri: 'leaf-cards.png' });
      await loadKitAlbedo(makeMockDevice(), '/flora/tree.glb', { bytes: new Uint8Array([1]), mimeType: 'image/png' });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(create).toHaveBeenCalledTimes(2);
    for (const call of create.mock.calls as unknown[][]) expect(call[1]).toMatchObject({ premultiplyAlpha: 'none' });
  });
});
