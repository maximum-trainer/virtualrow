/**
 * GLB-kit scenery shadow-depth pipeline (#591-fu P1c). Mirrors the lit
 * `sceneryMesh` pass but depth-only. One draw per registered mesh per
 * cascade; borrows the position + index + per-mesh instance buffers from
 * the lit `SceneryMeshPass` via `forEachActiveMesh`.
 */

/// <reference types="@webgpu/types" />

import sceneryMeshDepthWgsl from './sceneryMeshDepth.wgsl?raw';
import { renderPipelineAsync } from '../engine/pipelineAsync';

export interface SceneryMeshDepthPipeline {
  pipeline: GPURenderPipeline;
  /**
   * `foliage-cards` — the same depth write for a mesh with leaf cards, which
   * drops the texels its albedo's alpha cuts away (group 2: that texture).
   */
  cutoutPipeline: GPURenderPipeline;
  textureLayout: GPUBindGroupLayout;
  sampler: GPUSampler;
  cascadeLayout: GPUBindGroupLayout;
  meshLayout: GPUBindGroupLayout;
  dispose(): void;
}

export const createSceneryMeshDepthPipeline = async (
  device: GPUDevice,
): Promise<SceneryMeshDepthPipeline> => {
  const module = device.createShaderModule({
    label: 'sceneryMeshDepth',
    code: sceneryMeshDepthWgsl,
  });
  const cascadeLayout = device.createBindGroupLayout({
    label: 'sceneryMeshDepth:cascade',
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
    ],
  });
  const meshLayout = device.createBindGroupLayout({
    label: 'sceneryMeshDepth:mesh',
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
    ],
  });
  const pipeline = await renderPipelineAsync(device, {
    label: 'sceneryMeshDepth',
    layout: device.createPipelineLayout({ bindGroupLayouts: [cascadeLayout, meshLayout] }),
    vertex: {
      module,
      entryPoint: 'vs_main',
      buffers: [
        // Only position (shaderLocation 0) — same xyz buffer the lit pass uses.
        { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] },
      ],
    },
    fragment: { module, entryPoint: 'fs_main', targets: [] },
    primitive: { topology: 'triangle-list', cullMode: 'back' },
    depthStencil: { depthWriteEnabled: true, depthCompare: 'less', format: 'depth32float' },
  });
  const textureLayout = device.createBindGroupLayout({
    label: 'sceneryMeshDepth:cutout',
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
    ],
  });
  const cutoutPipeline = await renderPipelineAsync(device, {
    label: 'sceneryMeshDepth-cutout',
    layout: device.createPipelineLayout({ bindGroupLayouts: [cascadeLayout, meshLayout, textureLayout] }),
    vertex: {
      module,
      entryPoint: 'vs_cutout',
      buffers: [
        { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] },
        { arrayStride: 12, attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x3' }] },
      ],
    },
    fragment: { module, entryPoint: 'fs_cutout', targets: [] },
    primitive: { topology: 'triangle-list', cullMode: 'back' },
    depthStencil: { depthWriteEnabled: true, depthCompare: 'less', format: 'depth32float' },
  });
  const sampler = device.createSampler({
    label: 'sceneryMeshDepth:cutout',
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
  });
  let disposed = false;
  return {
    pipeline,
    cutoutPipeline,
    textureLayout,
    sampler,
    cascadeLayout,
    meshLayout,
    dispose() {
      if (disposed) return;
      disposed = true;
    },
  };
};

export const createSceneryMeshDepthCascadeBindGroup = (
  device: GPUDevice,
  layout: GPUBindGroupLayout,
  cascadeUniforms: GPUBuffer,
  label = 'sceneryMeshDepth:cascade',
): GPUBindGroup =>
  device.createBindGroup({
    label,
    layout,
    entries: [{ binding: 0, resource: { buffer: cascadeUniforms } }],
  });

export const createSceneryMeshDepthMeshBindGroup = (
  device: GPUDevice,
  layout: GPUBindGroupLayout,
  instanceBuffer: GPUBuffer,
  label = 'sceneryMeshDepth:mesh',
  range?: { offset: number; size: number },
): GPUBindGroup =>
  device.createBindGroup({
    label,
    layout,
    entries: [{ binding: 0, resource: range ? { buffer: instanceBuffer, ...range } : { buffer: instanceBuffer } }],
  });

/** `foliage-cards` — group 2 of the cutout pipeline: the mesh's albedo (the leaf atlas). */
export const createSceneryMeshDepthCutoutBindGroup = (
  device: GPUDevice,
  depth: Pick<SceneryMeshDepthPipeline, 'textureLayout' | 'sampler'>,
  texture: GPUTexture,
  label = 'sceneryMeshDepth:cutout',
): GPUBindGroup =>
  device.createBindGroup({
    label,
    layout: depth.textureLayout,
    entries: [
      { binding: 0, resource: texture.createView() },
      { binding: 1, resource: depth.sampler },
    ],
  });
