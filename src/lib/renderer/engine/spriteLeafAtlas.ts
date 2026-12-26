/**
 * The leaf atlases of the sprite flora (the `foliage` instance pools), built
 * only when the scene draws such a pool. With `sprite-trees-off` (ready from
 * basic) none is drawn, and neither atlas is painted, fetched or uploaded:
 * the sprite pass mounts on its own 1×1 placeholder, and the loading bar's
 * "trees" phase settles at once.
 */

import { createFoliageAtlasPainter } from '../../scenery/foliageAtlasPaint';
import FoliageAtlasWorker from '../../scenery/foliageAtlasWorker?worker';
import { FOLIAGE_SHAPES, FOLIAGE_VARIANT_COUNT } from '../../scenery/foliageTexture';
import { uploadFoliageAtlas } from './foliageAtlasUpload';
import { measureAttachAsync } from './attachMeasure';
import { loadFloraAtlas } from './textureLoader';
import { mipLevelCountFor, textureBytes } from './textures';
import type { TelemetryHandles } from './telemetry';
import type { EngineLoadPhase } from './rideSceneTypes';

/** The painted atlas the sprite pass samples; absent when no sprite pool is drawn. */
export interface SpriteLeafAtlas {
  readonly bindings: { foliageAtlasView: GPUTextureView; foliageSampler: GPUSampler } | null;
  /** Settles once the atlas is painted and uploaded (at once without one). */
  readonly ready: Promise<void>;
}

/**
 * Per-species leaf atlas (#549 slice 3). #917 FR1 lays each species out as
 * one 512×512 RGBA layer holding its four variants (FOLIAGE_VARIANT_COUNT)
 * as a 2×2 grid of 256×256 tiles; the shader picks a layer from the species
 * and a quadrant from the per-instance seed.
 */
export const createSpriteLeafAtlas = (device: GPUDevice, drawn: boolean): SpriteLeafAtlas => {
  if (!drawn) return { bindings: null, ready: Promise.resolve() };
  const size = 512;
  void FOLIAGE_VARIANT_COUNT;
  const texture = device.createTexture({
    label: 'foliage-atlas',
    size: { width: size, height: size, depthOrArrayLayers: FOLIAGE_SHAPES.length },
    format: 'rgba8unorm-srgb',
    // #719 VP-01 FR3 — a full mip chain, so the linear mipmap filter does
    // not alias against the painted leaf grain at distance.
    mipLevelCount: mipLevelCountFor(size, size),
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  // #729 FR2 — painted in a worker (inline under SSR / jsdom) while the boat
  // and the crew load, then uploaded in one write per mip level. A queue
  // without writeTexture (the attach-test mock) gets no upload, so nothing is
  // painted either. Timed as `vr:attach:atlas`.
  const painter = createFoliageAtlasPainter(
    typeof Worker === 'undefined' ? {} : { workerFactory: () => new FoliageAtlasWorker({ name: 'foliage-atlas' }) },
  );
  const ready =
    typeof device.queue.writeTexture === 'function'
      ? measureAttachAsync('atlas', () => painter.paint(size).then((atlas) => { uploadFoliageAtlas(device.queue, texture, atlas); }))
          .finally(() => painter.dispose())
      : Promise.resolve();
  const foliageSampler = device.createSampler({
    label: 'foliage',
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
  });
  return { bindings: { foliageAtlasView: texture.createView({ dimension: '2d-array' }), foliageSampler }, ready };
};

/**
 * Lazy flora atlas load (#562 FR2 / FR3): KTX2 on high and up, else the
 * PNG; its kind and bytes go to telemetry for the smoke. Without a drawn
 * sprite pool nothing is fetched: the kind reads `none` and the phase is
 * done. Returns what to call on dispose.
 */
export const loadSpriteFloraAtlas = (
  device: GPUDevice,
  deps: {
    drawn: boolean;
    tier: string | undefined;
    url: string;
    textures: TelemetryHandles['textures'];
    onLoadPhase: ((phase: EngineLoadPhase, status: 'done' | 'failed') => void) | undefined;
    disposed: () => boolean;
  },
): (() => void) => {
  const { textures } = deps;
  if (!deps.drawn) {
    textures.atlasKind = 'none';
    deps.onLoadPhase?.('atlas', 'done');
    return () => undefined;
  }
  let handle: Awaited<ReturnType<typeof loadFloraAtlas>> | null = null;
  // #917 FR1 — 8 species slices × 2×2 variant tiles of 256²: a 4×2 grid of 512² slices.
  void loadFloraAtlas(device, deps.tier, { url: deps.url, pngWidth: 2048, pngHeight: 1024 })
    .then((h) => {
      if (deps.disposed()) {
        h.texture.dispose();
        return;
      }
      handle = h;
      deps.onLoadPhase?.('atlas', 'done');
      textures.atlasKind = h.kind;
      textures.transcodedMs = h.transcodedMs;
      textures.mipsGenerated = h.texture.mipLevelCount;
      const format = h.kind === 'ktx2' ? 'bc7-rgba-unorm-srgb' : 'rgba8unorm-srgb';
      textures.atlasBytes = textureBytes(h.texture.width, h.texture.height, format, h.texture.mipLevelCount);
    })
    .catch(() => {
      textures.atlasKind = 'placeholder';
      if (!deps.disposed()) deps.onLoadPhase?.('atlas', 'failed');
    });
  return () => handle?.texture.dispose();
};
