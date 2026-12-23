/// <reference types="@webgpu/types" />
/**
 * `water-spectrum` (docs/graphics-roadmap.md) — sums the water's wave set
 * (`plan/waterSpectrum.ts`) into a tiling slope texture each frame, with a
 * box-filtered mip chain down to 16² so far water samples a level that does
 * not alias. The water fragment (`spectrumSlope`) takes its train slope from
 * two samples of it instead of the twelve analytic trains. Run by
 * `waterMotion` before the water, beside the ripple patch.
 */
import type { FrameContext, Pass } from './frameGraph';
import { computePipelineAsync } from './pipelineAsync';
import { tierCapsFor } from './tierCaps';
import {
  SPECTRUM_DOWNSAMPLE_WGSL,
  SPECTRUM_PACK_FLOATS,
  SPECTRUM_SUM_WGSL,
  SPECTRUM_TILE_M,
  packSpectrumFrame,
  waterSpectrumWaves,
} from '../plan/waterSpectrum';

/** A water pass the tile can be handed to. */
export interface SpectrumReceiver {
  setSpectrum(view: GPUTextureView): void;
}

export interface WaterSpectrum {
  readonly pass: Pass;
  connect(water: Partial<SpectrumReceiver>): void;
}

const WORKGROUP = 8;
const SMALLEST_MIP = 16;

/** Texels a side of the tile, from `tierCaps` (#455 AC3: no inline tier strings). */
export const spectrumSizeFor = (tier: string | undefined): number => tierCapsFor(tier ?? 'medium').waterSpectrumSize;

export const createWaterSpectrum = (device: GPUDevice, tier: string | undefined): Promise<WaterSpectrum> => {
  const size = spectrumSizeFor(tier);
  const levels = Math.log2(size / SMALLEST_MIP) + 1;
  const sumModule = device.createShaderModule({ label: 'water-spectrum-sum', code: SPECTRUM_SUM_WGSL });
  const downModule = device.createShaderModule({ label: 'water-spectrum-down', code: SPECTRUM_DOWNSAMPLE_WGSL });
  return Promise.all([
    computePipelineAsync(device, { label: 'water-spectrum-sum', layout: 'auto', compute: { module: sumModule, entryPoint: 'cs_sum' } }),
    computePipelineAsync(device, { label: 'water-spectrum-down', layout: 'auto', compute: { module: downModule, entryPoint: 'cs_down' } }),
  ]).then(([sumPipeline, downPipeline]) => {
    const waves = waterSpectrumWaves();
    const packed = new Float32Array(waves.length * SPECTRUM_PACK_FLOATS);
    const texture = device.createTexture({
      label: 'water-spectrum',
      size: { width: size, height: size },
      mipLevelCount: levels,
      format: 'rgba16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
    });
    const level = (mip: number): GPUTextureView => texture.createView({ baseMipLevel: mip, mipLevelCount: 1 });
    const params = device.createBuffer({ label: 'water-spectrum-params', size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const header = new ArrayBuffer(16);
    const view = new DataView(header);
    view.setUint32(0, size, true);
    view.setUint32(4, waves.length, true);
    view.setFloat32(8, SPECTRUM_TILE_M / size, true);
    device.queue.writeBuffer(params, 0, header);
    const waveBuffer = device.createBuffer({ label: 'water-spectrum-waves', size: packed.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const sumGroup = device.createBindGroup({
      label: 'water-spectrum-sum',
      layout: sumPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: params } },
        { binding: 1, resource: { buffer: waveBuffer } },
        { binding: 2, resource: level(0) },
      ],
    });
    const downGroups = Array.from({ length: levels - 1 }, (_, m) =>
      device.createBindGroup({
        label: `water-spectrum-down-${m + 1}`,
        layout: downPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: level(m) },
          { binding: 1, resource: level(m + 1) },
        ],
      }),
    );
    const sampled = texture.createView();
    let disposed = false;
    const pass: Pass = {
      name: 'water-spectrum',
      encode(ctx: FrameContext) {
        if (disposed) return;
        packSpectrumFrame(waves, ctx.frame.time, packed);
        device.queue.writeBuffer(waveBuffer, 0, packed);
        const cp = ctx.encoder.beginComputePass({ label: 'water-spectrum' });
        cp.setPipeline(sumPipeline);
        cp.setBindGroup(0, sumGroup);
        const groups = Math.ceil(size / WORKGROUP);
        cp.dispatchWorkgroups(groups, groups);
        cp.setPipeline(downPipeline);
        downGroups.forEach((group, m) => {
          const n = Math.ceil((size >> (m + 1)) / WORKGROUP);
          cp.setBindGroup(0, group);
          cp.dispatchWorkgroups(n, n);
        });
        cp.end();
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        texture.destroy();
        params.destroy();
        waveBuffer.destroy();
      },
    };
    return {
      pass,
      connect(water) {
        water.setSpectrum?.(sampled);
      },
    };
  });
};
