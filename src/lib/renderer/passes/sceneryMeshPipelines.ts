/**
 * The scenery mesh pass's pipelines and their layout (moved out of
 * `sceneryMesh.ts`, #1141: the pass function was 1,100 lines).
 */

import type { GraphicsFeatureFlags } from '../../scene/graphicsFeatures';
import { renderPipelineAsync } from '../engine/pipelineAsync';
import { sceneMultisample } from '../engine/msaa';

export interface SceneryMeshPipelines {
  readonly pipeline: GPURenderPipeline;
  /** `foliage-cards` depth pre-pass, null where cards use alpha-to-coverage or are off. */
  readonly cutoutPipeline: GPURenderPipeline | null;
  readonly cardsLitPipeline: GPURenderPipeline | null;
  /** #728 FR2 — the race ghost. */
  readonly translucentPipeline: GPURenderPipeline;
}

/**
 * `foliage-cards` — where the scene is multisampled, a leaf card writes its
 * edge as coverage (alpha-to-coverage) instead of a hard cut: soft leaf
 * edges and far less shimmer in motion, at no extra fragment cost.
 */
export const cardAlphaToCoverage = (graphics: GraphicsFeatureFlags | undefined, sampleCount: number): boolean =>
  graphics?.['foliage-cards'] === true && sampleCount > 1;

/** The opaque scenery pipelines' layout, written out: groups 0 (frame), 1 (mesh) and the shadow group. */
const sceneryPipelineLayout = (device: GPUDevice, receiveShadows: boolean): GPUPipelineLayout => {
  // Read here, not at module load: tests run without the WebGPU globals.
  const SCENERY_STAGES = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
  const frame = device.createBindGroupLayout({
    label: 'sceneryMesh-frame-layout',
    entries: [0, 1, 2].map((binding) => ({ binding, visibility: SCENERY_STAGES, buffer: { type: 'uniform' as const } })),
  });
  const mesh = device.createBindGroupLayout({
    label: 'sceneryMesh-mesh-layout',
    entries: [
      { binding: 1, visibility: SCENERY_STAGES, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: SCENERY_STAGES, buffer: { type: 'uniform' } },
      { binding: 3, visibility: SCENERY_STAGES, texture: { sampleType: 'float' } },
      { binding: 4, visibility: SCENERY_STAGES, sampler: { type: 'filtering' } },
    ],
  });
  const shadow = receiveShadows
    ? device.createBindGroupLayout({
        label: 'sceneryMesh-shadow-layout',
        entries: [
          { binding: 0, visibility: SCENERY_STAGES, buffer: { type: 'uniform' } },
          { binding: 1, visibility: SCENERY_STAGES, texture: { sampleType: 'depth' } },
          { binding: 2, visibility: SCENERY_STAGES, sampler: { type: 'comparison' } },
        ],
      })
    : null;
  return device.createPipelineLayout({ label: 'sceneryMesh-shared', bindGroupLayouts: shadow ? [frame, mesh, shadow] : [frame, mesh] });
};

/**
 * `foliage-cards` — whether the card trees get a depth pre-pass: wherever
 * their cut-out is a discard, not alpha-to-coverage (no MSAA, e.g. `taa`).
 */
export const cardsDepthPrepass = (graphics: GraphicsFeatureFlags | undefined, sampleCount: number): boolean =>
  graphics?.['foliage-cards'] === true && !cardAlphaToCoverage(graphics, sampleCount);

/**
 * The scenery pass's render pipelines: the opaque pass, the `foliage-cards`
 * depth pre-pass pair where cards cut out by discard, and the race ghost's
 * translucent pass. Created in this order, as before the split.
 */
export const createSceneryMeshPipelines = (
  device: GPUDevice,
  module: GPUShaderModule,
  format: GPUTextureFormat,
  graphics: GraphicsFeatureFlags | undefined,
  receiveShadows: boolean,
): Promise<SceneryMeshPipelines> => {
  const vertexBuffers: GPUVertexBufferLayout[] = [
    { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] },
    { arrayStride: 12, attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x3' }] },
    { arrayStride: 16, attributes: [{ shaderLocation: 2, offset: 0, format: 'float32x4' }] },
    // #846 FR5 — (u, v, textured).
    { arrayStride: 12, attributes: [{ shaderLocation: 3, offset: 0, format: 'float32x3' }] },
    // #1040 FR1 — scalar AO, 1.0 for meshes that inherit the default buffer.
    { arrayStride: 4, attributes: [{ shaderLocation: 4, offset: 0, format: 'float32' }] },
  ];
  const vertex: GPUVertexState = { module, entryPoint: 'vs_main', buffers: vertexBuffers };
  const triangles: GPUPrimitiveState = { topology: 'triangle-list', cullMode: 'back' };
  const sampleCount = sceneMultisample(device).count ?? 1;
  // `foliage-cards` pre-pass — explicit layouts: a layout taken from an
  // `auto` pipeline binds only that pipeline's bind groups.
  const sharedLayout = cardsDepthPrepass(graphics, sampleCount) ? sceneryPipelineLayout(device, receiveShadows) : null;
  const opaque = (): Promise<GPURenderPipeline> =>
    renderPipelineAsync(device, {
      multisample: {
        ...sceneMultisample(device),
        ...(cardAlphaToCoverage(graphics, sampleCount) ? { alphaToCoverageEnabled: true } : {}),
      },
      label: 'sceneryMesh',
      layout: sharedLayout ?? 'auto',
      vertex,
      fragment: { module, entryPoint: 'fs_main', targets: [{ format }] },
      primitive: triangles,
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    });
  // `foliage-cards` without alpha-to-coverage — a depth pre-pass for meshes
  // with leaf cards. A shader that may discard and writes depth loses early
  // depth rejection, so every leaf layer was lit in full. The pre-pass lays
  // down the cards' depth through `fs_cutout`; the lit pass then tests
  // `equal`, writes no depth, and lights each pixel once. All three share
  // `sharedLayout`, so the same bind groups serve them.
  const cardsPair = (): Promise<readonly [GPURenderPipeline | null, GPURenderPipeline | null]> =>
    sharedLayout
      ? Promise.all([
          renderPipelineAsync(device, {
            multisample: sceneMultisample(device),
            label: 'sceneryMesh-cutout',
            layout: sharedLayout,
            vertex,
            fragment: { module, entryPoint: 'fs_cutout', targets: [{ format, writeMask: 0 }] },
            primitive: triangles,
            depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
          }),
          renderPipelineAsync(device, {
            multisample: sceneMultisample(device),
            label: 'sceneryMesh-cards-lit',
            layout: sharedLayout,
            vertex,
            fragment: { module, entryPoint: 'fs_main', targets: [{ format }] },
            primitive: triangles,
            depthStencil: { format: 'depth32float', depthWriteEnabled: false, depthCompare: 'equal' },
          }),
        ])
      : Promise.resolve([null, null]);
  // #728 FR2 — the race ghost: the same mesh, blended over what is behind
  // it. It tests against the scene's depth but does not write it, so the
  // water and the player's boat stay visible through it.
  const translucent = (): Promise<GPURenderPipeline> =>
    renderPipelineAsync(device, {
      multisample: sceneMultisample(device),
      label: 'sceneryMesh-translucent',
      layout: 'auto',
      vertex,
      fragment: {
        module,
        entryPoint: 'fs_main',
        targets: [
          {
            format,
            blend: {
              color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            },
          },
        ],
      },
      primitive: triangles,
      depthStencil: { format: 'depth32float', depthWriteEnabled: false, depthCompare: 'less' },
    });
  // One after another, as the pass always created them.
  return opaque().then((pipeline) =>
    cardsPair().then(([cutoutPipeline, cardsLitPipeline]) =>
      translucent().then((translucentPipeline) => ({ pipeline, cutoutPipeline, cardsLitPipeline, translucentPipeline })),
    ),
  );
};
