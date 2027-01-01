/**
 * Loads a photographic detail map into a mipmapped `rgba8unorm` texture:
 * linear data, not colour. Null when it does not load; the passes keep their
 * stand-in. `ground-photo` is the bank ground's (`scenery/groundDetail.ts`),
 * `terrain-cliffs` the rock's (`scenery/rockPhoto.ts`).
 */

/// <reference types="@webgpu/types" />

import { groundDetailUrl } from '../../scenery/groundDetail';
import { rockPhotoUrl } from '../../scenery/rockPhoto';
import { bitmapOf } from './buildingAtlasLoader';
import { generateMips, mipLevelCountFor } from './textures';

type LoadBitmap = (url: string) => Promise<ImageBitmap | null>;

const loadDetailMap = (device: GPUDevice, label: string, url: string, bitmap: LoadBitmap): Promise<GPUTexture | null> =>
  bitmap(url).then((img) => {
    if (!img) return null;
    const format: GPUTextureFormat = 'rgba8unorm';
    const mipLevelCount = mipLevelCountFor(img.width, img.height);
    const texture = device.createTexture({
      label,
      size: { width: img.width, height: img.height },
      format,
      mipLevelCount,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    device.queue.copyExternalImageToTexture?.({ source: img }, { texture, mipLevel: 0 }, { width: img.width, height: img.height });
    generateMips(device, texture, img.width, img.height, mipLevelCount, format);
    return texture;
  });

export const loadGroundDetail = (device: GPUDevice, bitmap: LoadBitmap = bitmapOf): Promise<GPUTexture | null> =>
  loadDetailMap(device, 'ground-detail', groundDetailUrl(), bitmap);

const rockPhotos = new WeakMap<GPUDevice, Promise<GPUTexture | null>>();

/** One for the device: the bank and the kit's rock share it, so neither pass destroys it. */
export const loadRockPhoto = (device: GPUDevice, bitmap: LoadBitmap = bitmapOf): Promise<GPUTexture | null> => {
  const known = rockPhotos.get(device);
  if (known) return known;
  const photo = loadDetailMap(device, 'rock-photo', rockPhotoUrl(), bitmap).catch(() => null).then((texture) => {
    // Not for good: the next scene asks again.
    if (!texture) rockPhotos.delete(device);
    return texture;
  });
  rockPhotos.set(device, photo);
  return photo;
};
