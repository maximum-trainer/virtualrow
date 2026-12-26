/**
 * #1194 FR5 — the building material atlas for the kit-mesh pass: the four
 * #846 albedo-detail slices (`/assets/buildings/albedo-<n>`) written into
 * the quadrants of one 2D texture (`MATERIAL_ATLAS_GRID` 4×4 tiles), so a
 * `d-osm-*` building or masonry bridge binds it as its mesh albedo and the
 * shader picks a tile per instance (`packKitMaterial`).
 *
 * KTX2 (BC7) where the device has `texture-compression-bc`, the PNGs where
 * it does not, and null when neither loads completely: the meshes then keep
 * their flat colours. Uploads once, never per frame.
 */

/// <reference types="@webgpu/types" />

import { BUILDING_MATERIAL_SLICES, buildingMaterialUrls } from '../../scenery/buildingMaterials';
import { generateMips, mipLevelCountFor } from './textures';
import { decodeKtx2, supportsBc7, type Ktx2Decoded } from './textureLoader';

export interface BuildingAtlas {
  readonly texture: GPUTexture;
  readonly kind: 'ktx2' | 'png';
  /** GPU bytes, every mip. */
  readonly bytes: number;
}

export interface BuildingAtlasDeps {
  decode?: (url: string) => Promise<Ktx2Decoded | null>;
  bitmap?: (url: string) => Promise<ImageBitmap | null>;
  url?: (path: string) => string;
}

/** Quadrant origin of slice `s`, in texels of a slice `size` wide. */
export const sliceOrigin = (s: number, size: number): { x: number; y: number } => ({ x: (s & 1) * size, y: (s >> 1) * size });

/** The image at `url`, decoded without premultiplying or colour conversion; null when it fails. */
export const bitmapOf = async (url: string): Promise<ImageBitmap | null> => {
  const fetchFn = (globalThis as unknown as { fetch?: typeof fetch }).fetch;
  const createBitmap = (globalThis as unknown as { createImageBitmap?: typeof createImageBitmap }).createImageBitmap;
  if (!fetchFn || !createBitmap) return null;
  try {
    const res = await fetchFn(url);
    if (!res.ok) return null;
    return await createBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  } catch {
    return null;
  }
};

const bc7Atlas = (device: GPUDevice, slices: readonly Ktx2Decoded[]): BuildingAtlas => {
  const size = slices[0]!.width;
  // A quadrant's origin must sit on a 4×4 block: stop at the 4-texel mip.
  const mipLevelCount = Math.min(...slices.map((s) => s.levels.length), Math.max(1, Math.log2(size) - 1));
  const texture = device.createTexture({
    label: 'building-atlas-bc7',
    size: { width: size * 2, height: size * 2 },
    format: 'bc7-rgba-unorm-srgb',
    mipLevelCount,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  let bytes = 0;
  slices.forEach((slice, s) => {
    let w = size;
    for (let mip = 0; mip < mipLevelCount; mip += 1) {
      const blocks = Math.max(1, Math.ceil(w / 4));
      const o = sliceOrigin(s, w);
      device.queue.writeTexture?.(
        { texture, mipLevel: mip, origin: { x: o.x, y: o.y } },
        slice.levels[mip] as BufferSource,
        { bytesPerRow: blocks * 16, rowsPerImage: blocks },
        { width: blocks * 4, height: blocks * 4 },
      );
      bytes += blocks * blocks * 16;
      w = Math.max(1, Math.floor(w / 2));
    }
  });
  return { texture, kind: 'ktx2', bytes };
};

const pngAtlas = (device: GPUDevice, slices: readonly ImageBitmap[]): BuildingAtlas => {
  const size = slices[0]!.width;
  const width = size * 2;
  const mipLevelCount = mipLevelCountFor(width, width);
  const format: GPUTextureFormat = 'rgba8unorm-srgb';
  const texture = device.createTexture({
    label: 'building-atlas-png',
    size: { width, height: width },
    format,
    mipLevelCount,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
  });
  slices.forEach((bitmap, s) => {
    const o = sliceOrigin(s, size);
    device.queue.copyExternalImageToTexture?.({ source: bitmap }, { texture, mipLevel: 0, origin: o }, { width: size, height: size });
  });
  generateMips(device, texture, width, width, mipLevelCount, format);
  return { texture, kind: 'png', bytes: Math.round(width * width * 4 * (4 / 3)) };
};

/** Loads the atlas, or null when neither the KTX2 nor the PNG set loads completely. */
export const loadBuildingAtlas = async (device: GPUDevice, deps: BuildingAtlasDeps = {}): Promise<BuildingAtlas | null> => {
  const decode = deps.decode ?? decodeKtx2;
  const bitmap = deps.bitmap ?? bitmapOf;
  const url = deps.url ?? ((u: string) => u);
  const urls = BUILDING_MATERIAL_SLICES.map((_, i) => buildingMaterialUrls(i).albedo);
  if (supportsBc7(device)) {
    const slices = await Promise.all(urls.map((u) => decode(url(`${u}.ktx2`))));
    if (slices.every(Boolean)) return bc7Atlas(device, slices as Ktx2Decoded[]);
  }
  const bitmaps = await Promise.all(urls.map((u) => bitmap(url(`${u}.png`))));
  if (bitmaps.every(Boolean)) return pngAtlas(device, bitmaps as ImageBitmap[]);
  return null;
};
