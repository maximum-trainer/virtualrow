/**
 * `ground-photo` — loads the bank ground's photographic detail map
 * (`scenery/groundDetail.ts`) into a mipmapped `rgba8unorm` texture: linear
 * data, not colour. Null when it does not load; the bank keeps its stand-in.
 */

/// <reference types="@webgpu/types" />

import { groundDetailUrl } from '../../scenery/groundDetail';
import { bitmapOf } from './buildingAtlasLoader';
import { generateMips, mipLevelCountFor } from './textures';

export const loadGroundDetail = (
  device: GPUDevice,
  bitmap: (url: string) => Promise<ImageBitmap | null> = bitmapOf,
): Promise<GPUTexture | null> =>
  bitmap(groundDetailUrl()).then((img) => {
    if (!img) return null;
    const format: GPUTextureFormat = 'rgba8unorm';
    const mipLevelCount = mipLevelCountFor(img.width, img.height);
    const texture = device.createTexture({
      label: 'ground-detail',
      size: { width: img.width, height: img.height },
      format,
      mipLevelCount,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    device.queue.copyExternalImageToTexture?.({ source: img }, { texture, mipLevel: 0 }, { width: img.width, height: img.height });
    generateMips(device, texture, img.width, img.height, mipLevelCount, format);
    return texture;
  });
