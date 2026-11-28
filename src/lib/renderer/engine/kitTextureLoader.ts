/**
 * #846 FR5 — load the albedo image a kit GLB's material points at.
 *
 * A `.ktx2` beside the GLB (KHR_texture_basisu) transcodes to BC7 where the
 * device has `texture-compression-bc`, else its sibling `.png` loads; an
 * image embedded in the GLB decodes from its bytes. Resolves null when none
 * of that works, and the mesh keeps its flat vertex colour (the kit's
 * fallback).
 */

/// <reference types="@webgpu/types" />

import type { GlbTextureRef } from '../../scenery/glbLoader';
import { decodeKtx2, supportsBc7, type Ktx2Decoded } from './textureLoader';
import { uploadBc7, uploadFromImageBitmap } from './textures';

export interface KitTextureDeps {
  decode?: (url: string) => Promise<Ktx2Decoded | null>;
  bitmapFromUrl?: (url: string) => Promise<ImageBitmap | null>;
  bitmapFromBytes?: (bytes: Uint8Array, mimeType: string) => Promise<ImageBitmap | null>;
}

/** `uri` resolved against the GLB's own URL (its folder). */
export const resolveBeside = (glbUrl: string, uri: string): string =>
  /^[a-z]+:|^\//i.test(uri) ? uri : glbUrl.slice(0, glbUrl.lastIndexOf('/') + 1) + uri;

const isKtx2 = (ref: GlbTextureRef): boolean => ref.mimeType === 'image/ktx2' || /\.ktx2$/i.test(ref.uri ?? '');

const defaultBitmapFromUrl = async (url: string): Promise<ImageBitmap | null> => {
  const fetchFn = (globalThis as unknown as { fetch?: typeof fetch }).fetch;
  const create = (globalThis as unknown as { createImageBitmap?: typeof createImageBitmap }).createImageBitmap;
  if (!fetchFn || !create) return null;
  try {
    const res = await fetchFn(url);
    return res.ok ? await create(await res.blob()) : null;
  } catch {
    return null;
  }
};

const defaultBitmapFromBytes = async (bytes: Uint8Array, mimeType: string): Promise<ImageBitmap | null> => {
  const create = (globalThis as unknown as { createImageBitmap?: typeof createImageBitmap }).createImageBitmap;
  if (!create) return null;
  try {
    return await create(new Blob([bytes as BlobPart], { type: mimeType }));
  } catch {
    return null;
  }
};

export const loadKitAlbedo = async (
  device: GPUDevice,
  glbUrl: string,
  ref: GlbTextureRef,
  deps: KitTextureDeps = {},
): Promise<GPUTexture | null> => {
  const decode = deps.decode ?? decodeKtx2;
  const fromUrl = deps.bitmapFromUrl ?? defaultBitmapFromUrl;
  const fromBytes = deps.bitmapFromBytes ?? defaultBitmapFromBytes;
  const label = `kit-albedo:${ref.uri ?? 'embedded'}`;
  if (ref.bytes) {
    const bitmap = await fromBytes(ref.bytes, ref.mimeType ?? 'image/png');
    return bitmap ? uploadFromImageBitmap(device, bitmap, { label, srgb: true }).texture : null;
  }
  if (!ref.uri) return null;
  const url = resolveBeside(glbUrl, ref.uri);
  if (isKtx2(ref)) {
    if (supportsBc7(device)) {
      const decoded = await decode(url);
      if (decoded) return uploadBc7(device, decoded.width, decoded.height, decoded.levels, { label, srgb: true }).texture;
    }
    const bitmap = await fromUrl(url.replace(/\.ktx2$/i, '.png'));
    return bitmap ? uploadFromImageBitmap(device, bitmap, { label, srgb: true }).texture : null;
  }
  const bitmap = await fromUrl(url);
  return bitmap ? uploadFromImageBitmap(device, bitmap, { label, srgb: true }).texture : null;
};
