import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createSpriteLeafAtlas, loadSpriteFloraAtlas } from '../spriteLeafAtlas';
import { makeMockDevice } from '../../__tests__/_mockWebGPU';

beforeAll(() => {
  (globalThis as unknown as { GPUTextureUsage: Record<string, number> }).GPUTextureUsage ??= {
    COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16,
  };
});

const textures = () => ({ atlasKind: 'pending' as 'ktx2' | 'png' | 'placeholder' | 'pending' | 'none', atlasBytes: 0, mipsGenerated: 0, transcodedMs: 0 });

describe('sprite leaf atlas (sprite-trees-off)', () => {
  it('makes no texture and is ready at once when no sprite pool is drawn', async () => {
    const device = makeMockDevice();
    const atlas = createSpriteLeafAtlas(device, false);
    expect(atlas.bindings).toBeNull();
    await expect(atlas.ready).resolves.toBeUndefined();
    expect(device.__log.createdTextures).toEqual([]);
  });

  it('makes the mipmapped array atlas and its sampler when a sprite pool is drawn', () => {
    const device = makeMockDevice();
    const atlas = createSpriteLeafAtlas(device, true);
    expect(atlas.bindings).not.toBeNull();
    expect(device.__log.createdTextures.map((t) => t.label)).toEqual(['foliage-atlas']);
  });

  it('fetches no flora atlas without a drawn pool: kind none, the trees phase done', () => {
    const device = makeMockDevice();
    const t = textures();
    const onLoadPhase = vi.fn();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const dispose = loadSpriteFloraAtlas(device, { drawn: false, tier: 'high', url: '/assets/flora/atlas', textures: t, onLoadPhase, disposed: () => false });
    expect(t.atlasKind).toBe('none');
    expect(onLoadPhase).toHaveBeenCalledWith('atlas', 'done');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(() => dispose()).not.toThrow();
    fetchSpy.mockRestore();
  });

  it('loads the flora atlas with a drawn pool and reports its kind', async () => {
    const device = makeMockDevice();
    const t = textures();
    const onLoadPhase = vi.fn();
    loadSpriteFloraAtlas(device, { drawn: true, tier: 'medium', url: '/assets/flora/atlas', textures: t, onLoadPhase, disposed: () => false });
    await vi.waitFor(() => expect(onLoadPhase).toHaveBeenCalledWith('atlas', 'done'));
    // jsdom has no createImageBitmap: the loader settles on its placeholder.
    expect(t.atlasKind).toBe('placeholder');
  });
});
