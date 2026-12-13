/**
 * #846 FR1, FR2 — load the building material slices into two texture
 * arrays (albedo-detail + roughness, and normals), one layer per profile.
 *
 * KTX2 (UASTC → BC7) where the device has `texture-compression-bc`, the
 * sibling PNGs where it does not, and a flat placeholder until either lands
 * (or when neither can: SSR, tests, a blocked fetch). Uploads once at load,
 * never per frame (FR1).
 */

/// <reference types="@webgpu/types" />

import { BUILDING_MATERIAL_SLICES, buildingMaterialUrls } from '../../scenery/buildingMaterials';
import { generateMips, mipLevelCountFor } from './textures';
import { decodeKtx2, supportsBc7, type Ktx2Decoded } from './textureLoader';

export type BuildingMaterialKind = 'ktx2' | 'png' | 'placeholder';

export interface BuildingMaterialTextures {
  albedo: GPUTexture;
  normal: GPUTexture;
  kind: BuildingMaterialKind;
  /** GPU bytes of both arrays, every mip. */
  bytes: number;
}

export interface BuildingMaterialLoaderDeps {
  decode?: (url: string) => Promise<Ktx2Decoded | null>;
  bitmap?: (url: string) => Promise<ImageBitmap | null>;
  url?: (path: string) => string;
}

const LAYERS = BUILDING_MATERIAL_SLICES.length;
const PLACEHOLDER_SIZE = 4;
/** Linear 0.5 grey (the detail mean) with a matte roughness. */
const PLACEHOLDER_ALBEDO: readonly number[] = [188, 188, 188, 220];
const PLACEHOLDER_NORMAL: readonly number[] = [128, 128, 255, 255];

const solidLayers = (device: GPUDevice, label: string, format: GPUTextureFormat, rgba: readonly number[]): GPUTexture => {
  const texture = device.createTexture({
    label,
    size: { width: PLACEHOLDER_SIZE, height: PLACEHOLDER_SIZE, depthOrArrayLayers: LAYERS },
    format,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  const bytes = new Uint8Array(PLACEHOLDER_SIZE * PLACEHOLDER_SIZE * 4 * LAYERS);
  for (let i = 0; i < bytes.length; i += 4) bytes.set(rgba, i);
  device.queue.writeTexture?.(
    { texture },
    bytes,
    { bytesPerRow: PLACEHOLDER_SIZE * 4, rowsPerImage: PLACEHOLDER_SIZE },
    { width: PLACEHOLDER_SIZE, height: PLACEHOLDER_SIZE, depthOrArrayLayers: LAYERS },
  );
  return texture;
};

/** Flat stand-ins the pass binds until the real slices arrive. */
export const createPlaceholderBuildingMaterials = (device: GPUDevice): BuildingMaterialTextures => ({
  albedo: solidLayers(device, 'buildings-albedo-placeholder', 'rgba8unorm-srgb', PLACEHOLDER_ALBEDO),
  normal: solidLayers(device, 'buildings-normal-placeholder', 'rgba8unorm', PLACEHOLDER_NORMAL),
  kind: 'placeholder',
  bytes: 2 * PLACEHOLDER_SIZE * PLACEHOLDER_SIZE * 4 * LAYERS,
});

const bc7Array = (device: GPUDevice, label: string, srgb: boolean, layers: readonly Ktx2Decoded[]): { texture: GPUTexture; bytes: number } => {
  const { width, height } = layers[0]!;
  const mipLevelCount = Math.min(...layers.map((l) => l.levels.length));
  const texture = device.createTexture({
    label,
    size: { width, height, depthOrArrayLayers: layers.length },
    format: srgb ? 'bc7-rgba-unorm-srgb' : 'bc7-rgba-unorm',
    mipLevelCount,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  let bytes = 0;
  layers.forEach((layer, z) => {
    let w = width;
    let h = height;
    for (let mip = 0; mip < mipLevelCount; mip += 1) {
      // BC7 is 4×4-blocked: write the block-aligned physical extent (see uploadBc7).
      const blocksX = Math.max(1, Math.ceil(w / 4));
      const blocksY = Math.max(1, Math.ceil(h / 4));
      device.queue.writeTexture?.(
        { texture, mipLevel: mip, origin: { x: 0, y: 0, z } },
        layer.levels[mip] as BufferSource,
        { bytesPerRow: blocksX * 16, rowsPerImage: blocksY },
        { width: blocksX * 4, height: blocksY * 4, depthOrArrayLayers: 1 },
      );
      bytes += blocksX * blocksY * 16;
      w = Math.max(1, Math.floor(w / 2));
      h = Math.max(1, Math.floor(h / 2));
    }
  });
  return { texture, bytes };
};

const rgba8Array = (device: GPUDevice, label: string, srgb: boolean, layers: readonly ImageBitmap[]): { texture: GPUTexture; bytes: number } => {
  const { width, height } = layers[0]!;
  const format: GPUTextureFormat = srgb ? 'rgba8unorm-srgb' : 'rgba8unorm';
  const mipLevelCount = mipLevelCountFor(width, height);
  const texture = device.createTexture({
    label,
    size: { width, height, depthOrArrayLayers: layers.length },
    format,
    mipLevelCount,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
  });
  layers.forEach((bitmap, z) => {
    device.queue.copyExternalImageToTexture?.(
      { source: bitmap },
      { texture, mipLevel: 0, origin: { x: 0, y: 0, z } },
      { width, height },
    );
    generateMips(device, texture, width, height, mipLevelCount, format, z);
  });
  return { texture, bytes: Math.round(width * height * 4 * layers.length * (4 / 3)) };
};

const defaultBitmap = async (url: string): Promise<ImageBitmap | null> => {
  const fetchFn = (globalThis as unknown as { fetch?: typeof fetch }).fetch;
  const createBitmap = (globalThis as unknown as { createImageBitmap?: typeof createImageBitmap }).createImageBitmap;
  if (!fetchFn || !createBitmap) return null;
  try {
    const res = await fetchFn(url);
    if (!res.ok) return null;
    // Roughness rides in alpha: keep RGB as authored.
    return await createBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  } catch {
    return null;
  }
};

/**
 * Loads the four slices. Resolves `null` when neither the KTX2 nor the PNG
 * set loads completely, so the caller keeps its placeholder.
 */
export const loadBuildingMaterials = async (
  device: GPUDevice,
  deps: BuildingMaterialLoaderDeps = {},
): Promise<BuildingMaterialTextures | null> => {
  const decode = deps.decode ?? decodeKtx2;
  const bitmap = deps.bitmap ?? defaultBitmap;
  const url = deps.url ?? ((u: string) => u);
  const urls = BUILDING_MATERIAL_SLICES.map((_, i) => buildingMaterialUrls(i));

  if (supportsBc7(device)) {
    const [albedo, normal] = await Promise.all([
      Promise.all(urls.map((u) => decode(url(u.albedo + '.ktx2')))),
      Promise.all(urls.map((u) => decode(url(u.normal + '.ktx2')))),
    ]);
    if (albedo.every(Boolean) && normal.every(Boolean)) {
      const a = bc7Array(device, 'buildings-albedo-bc7', true, albedo as Ktx2Decoded[]);
      const n = bc7Array(device, 'buildings-normal-bc7', false, normal as Ktx2Decoded[]);
      return { albedo: a.texture, normal: n.texture, kind: 'ktx2', bytes: a.bytes + n.bytes };
    }
  }
  const [albedo, normal] = await Promise.all([
    Promise.all(urls.map((u) => bitmap(url(u.albedo + '.png')))),
    Promise.all(urls.map((u) => bitmap(url(u.normal + '.png')))),
  ]);
  if (albedo.every(Boolean) && normal.every(Boolean)) {
    const a = rgba8Array(device, 'buildings-albedo-png', true, albedo as ImageBitmap[]);
    const n = rgba8Array(device, 'buildings-normal-png', false, normal as ImageBitmap[]);
    return { albedo: a.texture, normal: n.texture, kind: 'png', bytes: a.bytes + n.bytes };
  }
  return null;
};
