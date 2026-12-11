/**
 * P5 (#562 FR1): texture pipeline primitives for the WebGPU engine.
 *
 * - `uploadFromImageBitmap` — RGBA8 sRGB (or linear) upload with the usage
 *   bits a mipmap writer needs.
 * - `generateMips` — D5-a of #562: a tiny vs/fs pipeline per mip level. One
 *   draw per level reads the previous level and writes the next; portable
 *   across every WebGPU implementation (no `storage` texture format
 *   requirement, which SwiftShader is picky about).
 *
 * Every texture declares a `released` flag the device layer tracks for
 * `dispose()` (NFR of #562).
 */

/// <reference types="@webgpu/types" />

import { renderPipelineAsync } from './pipelineAsync';

export interface EngineTexture {
  texture: GPUTexture;
  view: GPUTextureView;
  width: number;
  height: number;
  mipLevelCount: number;
  format: GPUTextureFormat;
  bytes: number;
  released: boolean;
  dispose(): void;
}

export interface UploadOpts {
  label?: string;
  srgb?: boolean;
  mipmap?: boolean;
}

const BYTES_PER_PIXEL: Record<string, number> = {
  'rgba8unorm': 4,
  'rgba8unorm-srgb': 4,
  'bgra8unorm': 4,
  'rgba16float': 8,
  'bc7-rgba-unorm': 1,
  'bc7-rgba-unorm-srgb': 1,
};

export const mipLevelCountFor = (w: number, h: number): number =>
  Math.floor(Math.log2(Math.max(w, h))) + 1;

export const textureBytes = (
  width: number,
  height: number,
  format: GPUTextureFormat,
  mipLevelCount: number,
): number => {
  const bpp = BYTES_PER_PIXEL[format] ?? 4;
  let total = 0;
  let w = width;
  let h = height;
  for (let i = 0; i < mipLevelCount; i += 1) {
    if (format.startsWith('bc7-')) {
      total += Math.ceil(w / 4) * Math.ceil(h / 4) * 16;
    } else {
      total += w * h * bpp;
    }
    w = Math.max(1, Math.floor(w / 2));
    h = Math.max(1, Math.floor(h / 2));
  }
  return total;
};

const makeHandle = (
  texture: GPUTexture,
  width: number,
  height: number,
  mipLevelCount: number,
  format: GPUTextureFormat,
): EngineTexture => {
  const view = texture.createView();
  const bytes = textureBytes(width, height, format, mipLevelCount);
  let released = false;
  return {
    texture,
    view,
    width,
    height,
    mipLevelCount,
    format,
    bytes,
    get released() {
      return released;
    },
    set released(v: boolean) {
      released = v;
    },
    dispose() {
      if (released) return;
      released = true;
      texture.destroy();
    },
  };
};

export const uploadFromImageBitmap = (
  device: GPUDevice,
  bitmap: ImageBitmap,
  opts: UploadOpts = {},
): EngineTexture => {
  const format: GPUTextureFormat = opts.srgb === false ? 'rgba8unorm' : 'rgba8unorm-srgb';
  const mipLevelCount = opts.mipmap === false ? 1 : mipLevelCountFor(bitmap.width, bitmap.height);
  const texture = device.createTexture({
    label: opts.label ?? 'engine-tex',
    size: { width: bitmap.width, height: bitmap.height },
    format,
    mipLevelCount,
    usage:
      GPUTextureUsage.TEXTURE_BINDING |
      GPUTextureUsage.COPY_DST |
      GPUTextureUsage.RENDER_ATTACHMENT,
  });
  device.queue.copyExternalImageToTexture?.(
    { source: bitmap },
    { texture, mipLevel: 0 },
    { width: bitmap.width, height: bitmap.height },
  );
  if (mipLevelCount > 1) generateMips(device, texture, bitmap.width, bitmap.height, mipLevelCount, format);
  return makeHandle(texture, bitmap.width, bitmap.height, mipLevelCount, format);
};

/**
 * Create a BC7-formatted texture handle from decoded KTX2 bytes. The caller
 * supplies the uncompressed byte length is not needed — BC7's block layout
 * fixes it. One `writeTexture` per mip level.
 */
export const uploadBc7 = (
  device: GPUDevice,
  width: number,
  height: number,
  mipData: ReadonlyArray<Uint8Array>,
  opts: { label?: string; srgb?: boolean } = {},
): EngineTexture => {
  const format: GPUTextureFormat = opts.srgb === false ? 'bc7-rgba-unorm' : 'bc7-rgba-unorm-srgb';
  const mipLevelCount = mipData.length;
  const texture = device.createTexture({
    label: opts.label ?? 'engine-bc7',
    size: { width, height },
    format,
    mipLevelCount,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  let w = width;
  let h = height;
  for (let i = 0; i < mipLevelCount; i += 1) {
    // BC7 is 4×4-blocked: the texture's PHYSICAL extent at each mip is
    // `ceil(logical / 4) * 4`, and writeTexture's copySize must be either a
    // multiple of 4 or exactly fill the remaining physical extent from the
    // origin. Passing the logical mip width (`w`) tripped Dawn validation
    // on the 2×2 and 1×1 mips with
    //   "copySize.width (1|2) is not a multiple of compressed texture format
    //    block width (4)."
    // and the whole write — not just the smallest mips — was discarded on
    // Chrome 156 / NVIDIA Turing, which is why the real-GPU regen rendered
    // pure black (every scenery texture sampled zeros). #648 run 41355366329.
    //
    // Fix: send the block-aligned PHYSICAL extent (`blocksX * 4` wide) and
    // the block-count rows, matching the WebGPU spec's definition of the
    // mip's physical size.
    const blocksX = Math.max(1, Math.ceil(w / 4));
    const blocksY = Math.max(1, Math.ceil(h / 4));
    device.queue.writeTexture?.(
      { texture, mipLevel: i },
      mipData[i] as BufferSource,
      { bytesPerRow: blocksX * 16, rowsPerImage: blocksY },
      { width: blocksX * 4, height: blocksY * 4 },
    );
    w = Math.max(1, Math.floor(w / 2));
    h = Math.max(1, Math.floor(h / 2));
  }
  return makeHandle(texture, width, height, mipLevelCount, format);
};

const MIPGEN_WGSL = /* wgsl */ `
  struct VSOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32> };
  @vertex fn vs(@builtin(vertex_index) vi: u32) -> VSOut {
    var p = array<vec2<f32>, 3>(
      vec2<f32>(-1.0, -3.0),
      vec2<f32>(-1.0,  1.0),
      vec2<f32>( 3.0,  1.0),
    );
    var out: VSOut;
    let xy = p[vi];
    out.pos = vec4<f32>(xy, 0.0, 1.0);
    out.uv = vec2<f32>((xy.x + 1.0) * 0.5, 1.0 - (xy.y + 1.0) * 0.5);
    return out;
  }
  @group(0) @binding(0) var src: texture_2d<f32>;
  @group(0) @binding(1) var samp: sampler;
  @fragment fn fs(in: VSOut) -> @location(0) vec4<f32> {
    return textureSample(src, samp, in.uv);
  }
`;

/**
 * #1222 (#1189 FR5) — the mip-generation pipelines of one device, one per
 * target format. Every kit texture that streamed in mid-row used to compile
 * a fresh shader and pipeline with the synchronous entry point, which Chrome
 * compiles on the GPU process's main thread, in line with the frame.
 */
interface MipPipelines {
  module: GPUShaderModule | null;
  byFormat: Map<GPUTextureFormat, GPURenderPipeline>;
  /** Pipelines that had to be compiled synchronously, at upload. */
  late: number;
}

const mipPipelinesByDevice = new WeakMap<GPUDevice, MipPipelines>();

const mipPipelinesOf = (device: GPUDevice): MipPipelines => {
  let entry = mipPipelinesByDevice.get(device);
  if (!entry) {
    entry = { module: null, byFormat: new Map(), late: 0 };
    mipPipelinesByDevice.set(device, entry);
  }
  return entry;
};

const mipDescriptor = (entry: MipPipelines, device: GPUDevice, format: GPUTextureFormat): GPURenderPipelineDescriptor => {
  entry.module ??= device.createShaderModule({ label: 'mipgen', code: MIPGEN_WGSL });
  return {
    label: `mipgen-${format}`,
    layout: 'auto',
    vertex: { module: entry.module, entryPoint: 'vs' },
    fragment: { module: entry.module, entryPoint: 'fs', targets: [{ format }] },
    primitive: { topology: 'triangle-list' },
  };
};

/** The formats kit and building textures upload as (`uploadFromImageBitmap`, `rgba8Array`). */
export const MIP_FORMATS: readonly GPUTextureFormat[] = ['rgba8unorm-srgb', 'rgba8unorm'];

/**
 * #1222 — compile the mip-generation pipeline for each of `formats` off the
 * GPU process's main thread (`createRenderPipelineAsync`), during loading, so
 * a texture that streams in mid-row compiles nothing.
 */
export const warmMipPipelines = async (
  device: GPUDevice,
  formats: readonly GPUTextureFormat[] = MIP_FORMATS,
): Promise<void> => {
  const entry = mipPipelinesOf(device);
  await Promise.all(
    formats
      .filter((format) => !entry.byFormat.has(format))
      .map(async (format) => {
        const pipeline = await renderPipelineAsync(device, mipDescriptor(entry, device, format));
        entry.byFormat.set(format, pipeline);
      }),
  );
};

/** #1222 telemetry — mip pipelines `device` had to compile at upload because they were not warmed. */
export const lateMipPipelineCompiles = (device: GPUDevice): number => mipPipelinesByDevice.get(device)?.late ?? 0;

const mipPipelineFor = (device: GPUDevice, format: GPUTextureFormat): GPURenderPipeline => {
  const entry = mipPipelinesOf(device);
  const cached = entry.byFormat.get(format);
  if (cached) return cached;
  const pipeline = device.createRenderPipeline(mipDescriptor(entry, device, format));
  entry.byFormat.set(format, pipeline);
  entry.late += 1;
  return pipeline;
};

/**
 * Generate mip levels 1..N on the GPU using a tiny vs/fs pipeline per level
 * (D5-a of #562). Writes `mipLevelCount - 1` levels; the base level must
 * already be uploaded.
 *
 * #1222 — the pipeline is made once per device and format, and warmed during
 * loading by {@link warmMipPipelines}.
 */
export const generateMips = (
  device: GPUDevice,
  texture: GPUTexture,
  width: number,
  height: number,
  mipLevelCount: number,
  format: GPUTextureFormat,
  /** #846 — the layer of a 2D-array texture to fill; omit for a plain 2D texture. */
  layer?: number,
): void => {
  if (mipLevelCount <= 1) return;
  const pipeline = mipPipelineFor(device, format);
  const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
  const encoder = device.createCommandEncoder({ label: 'mipgen' });
  let w = width;
  let h = height;
  for (let i = 1; i < mipLevelCount; i += 1) {
    w = Math.max(1, Math.floor(w / 2));
    h = Math.max(1, Math.floor(h / 2));
    const layerView: GPUTextureViewDescriptor =
      layer === undefined ? {} : { dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1 };
    const srcView = texture.createView({ ...layerView, baseMipLevel: i - 1, mipLevelCount: 1 });
    const dstView = texture.createView({ ...layerView, baseMipLevel: i, mipLevelCount: 1 });
    const bind = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: srcView },
        { binding: 1, resource: sampler },
      ],
    });
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: dstView, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bind);
    pass.draw(3);
    pass.end();
  }
  device.queue.submit([encoder.finish()]);
};

/**
 * Minimal 2×2 placeholder texture. Used as the default binding when a
 * material declares an optional detail-texture slot but the tier doesn't
 * wire a real one in (#562 FR6).
 */
export const createPlaceholderTexture = (
  device: GPUDevice,
  rgba: [number, number, number, number] = [0, 0, 0, 0],
): EngineTexture => {
  const texture = device.createTexture({
    label: 'placeholder',
    size: { width: 2, height: 2 },
    format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  const bytes = new Uint8Array(4 * 4);
  for (let i = 0; i < 4; i += 1) {
    bytes[i * 4 + 0] = rgba[0];
    bytes[i * 4 + 1] = rgba[1];
    bytes[i * 4 + 2] = rgba[2];
    bytes[i * 4 + 3] = rgba[3];
  }
  device.queue.writeTexture?.(
    { texture },
    bytes,
    { bytesPerRow: 8 },
    { width: 2, height: 2 },
  );
  return makeHandle(texture, 2, 2, 1, 'rgba8unorm');
};
