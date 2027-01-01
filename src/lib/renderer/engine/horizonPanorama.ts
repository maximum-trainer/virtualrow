/// <reference types="@webgpu/types" />
/**
 * #1600 — the horizon panorama the water reflects where its screen-space
 * reflection finds nothing (`plan/horizonPanorama.ts` holds the maths).
 * One slice is baked a frame into a back texture; once the last is in, the
 * next frame's `update` reports the new bake eye and that frame's `encode`
 * hands the water the finished texture, so the water never reads a bake
 * against another bake's eye. Below medium (`tierCaps.panoramaWidth` 0)
 * there is none and the water keeps its sky reflection (FR5).
 */
import type { FrameContext, Pass } from './frameGraph';
import { renderPipelineAsync } from './pipelineAsync';
import { tierCapsFor } from './tierCaps';
import { AERIAL_FOG_WGSL, HORIZON_HAZE_WGSL, lightingBindingWgsl, SKY_COLOUR_WGSL } from './shaderSnippets';
import type { TerrainGeometry } from '../passes/bankTerrain';
import { HIGHLAND_WGSL } from '../plan/highland';
import type { SceneryMeshPass } from '../passes/sceneryMesh';
import panoramaWgsl from '../passes/horizonPanorama.wgsl?raw';
import {
  createPanoramaBakeState,
  panoramaEye,
  panoramaSchedule,
  panoramaSliceViewProj,
  PANORAMA_SLICES,
  type PanoramaFx,
} from '../plan/horizonPanorama';

export const HORIZON_PANORAMA_SHADER_CODE = lightingBindingWgsl(1) + SKY_COLOUR_WGSL + HORIZON_HAZE_WGSL + AERIAL_FOG_WGSL + HIGHLAND_WGSL + panoramaWgsl;
export const HORIZON_PANORAMA_FORMAT: GPUTextureFormat = 'rgba16float';

/** A water pass the panorama can be handed to. */
export interface PanoramaReceiver {
  setPanorama(view: GPUTextureView): void;
}

export interface PanoramaSources {
  frameUniforms: GPUBuffer;
  lightingUniforms: GPUBuffer;
  scenery: Pick<SceneryMeshPass, 'forEachShadowCasterIn' | 'staticCasterVersion'>;
  /** `terrain-heightmap` — the land beyond the bank, once its pass is built; null without it. */
  terrain?: Promise<TerrainGeometry | null> | undefined;
}

interface TerrainBake {
  readonly geometry: TerrainGeometry;
  readonly pipeline: GPURenderPipeline;
}

export interface HorizonPanorama {
  /** The bake pass: at most one slice a frame; goes before the water. */
  readonly pass: Pass;
  connect(water: Partial<PanoramaReceiver>): void;
  /** The boat this frame; the live bake's eye for `writeWaterFx` (null until the first bake is in). */
  update(frame: { boatX: number; boatZ: number; dt: number }): PanoramaFx | null;
  /** What the bakes have cost so far (#1600 AC3 telemetry). */
  readonly stats: { bakes: number; slices: number; draws: number };
}

/** The slice's uniform: view-projection (64 B) + eye (16 B). */
const VIEW_BYTES = 80;

export const createHorizonPanorama = (
  device: GPUDevice,
  tier: string | undefined,
  sources: PanoramaSources,
): Promise<HorizonPanorama | null> => {
  const caps = tierCapsFor(tier);
  const width = caps.panoramaWidth;
  const height = caps.panoramaHeight;
  if (width === 0 || height === 0) return Promise.resolve(null);
  const module = device.createShaderModule({ label: 'horizon-panorama', code: HORIZON_PANORAMA_SHADER_CODE });
  const frameLayout = device.createBindGroupLayout({
    label: 'horizon-panorama:frame',
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      { binding: 2, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
    ],
  });
  const meshLayout = device.createBindGroupLayout({
    label: 'horizon-panorama:mesh',
    entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } }],
  });
  const terrain = (sources.terrain ?? Promise.resolve(null)).then((geometry): Promise<TerrainBake | null> | null =>
    geometry &&
    renderPipelineAsync(device, {
      label: 'horizon-panorama:terrain',
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout] }),
      vertex: {
        module,
        entryPoint: 'vs_terrain',
        buffers: [
          { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] },
          { arrayStride: 12, attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x3' }] },
        ],
      },
      fragment: { module, entryPoint: 'fs_terrain', targets: [{ format: HORIZON_PANORAMA_FORMAT }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { depthWriteEnabled: true, depthCompare: 'less', format: 'depth32float' },
    }).then((pipeline) => ({ geometry, pipeline })),
  );
  const kit = renderPipelineAsync(device, {
    label: 'horizon-panorama',
    layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, meshLayout] }),
    vertex: {
      module,
      entryPoint: 'vs_main',
      buffers: [
        { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] },
        { arrayStride: 12, attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x3' }] },
        { arrayStride: 16, attributes: [{ shaderLocation: 2, offset: 0, format: 'float32x4' }] },
      ],
    },
    fragment: { module, entryPoint: 'fs_main', targets: [{ format: HORIZON_PANORAMA_FORMAT }] },
    primitive: { topology: 'triangle-list', cullMode: 'back' },
    depthStencil: { depthWriteEnabled: true, depthCompare: 'less', format: 'depth32float' },
  });
  return Promise.all([kit, terrain]).then(([pipeline, land]) => buildPanorama(device, pipeline, land, meshLayout, frameLayout, sources, width, height));
};

const buildPanorama = (
  device: GPUDevice,
  pipeline: GPURenderPipeline,
  land: TerrainBake | null,
  meshLayout: GPUBindGroupLayout,
  frameLayout: GPUBindGroupLayout,
  { frameUniforms, lightingUniforms, scenery }: PanoramaSources,
  width: number,
  height: number,
): HorizonPanorama => {
  const colour = [0, 1].map((i) =>
    device.createTexture({
      label: `horizon-panorama-${i}`,
      size: { width, height },
      format: HORIZON_PANORAMA_FORMAT,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    }),
  );
  const views = colour.map((t) => t.createView());
  const depth = device.createTexture({ label: 'horizon-panorama-depth', size: { width, height }, format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT });
  const depthView = depth.createView();
  const viewBuffer = device.createBuffer({ label: 'horizon-panorama-view', size: VIEW_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const frameBindGroup = device.createBindGroup({
    label: 'horizon-panorama:frame',
    layout: frameLayout,
    entries: [
      { binding: 0, resource: { buffer: frameUniforms } },
      { binding: 1, resource: { buffer: lightingUniforms } },
      { binding: 2, resource: { buffer: viewBuffer } },
    ],
  });
  const meshBindGroups = new Map<string, { buffer: GPUBuffer; offset: number; bindGroup: GPUBindGroup }>();
  const viewData = new Float32Array(VIEW_BYTES / 4);
  const state = createPanoramaBakeState();
  const sliceWidth = width / PANORAMA_SLICES;
  let receiver: Partial<PanoramaReceiver> | null = null;
  let front = 0;
  let boatX = 0;
  let boatZ = 0;
  let pendingDt = 0;
  let placed = false;
  /** The bake whose last slice is in, waiting for `update` to report its eye. */
  let finished: PanoramaFx | null = null;
  let live: PanoramaFx | null = null;
  let flip = false;
  let disposed = false;
  const stats = { bakes: 0, slices: 0, draws: 0 };

  const bakeSlice = (ctx: FrameContext, slice: number, x: number, z: number): void => {
    const eye = panoramaEye(x, z);
    const viewProj = viewData.subarray(0, 16);
    panoramaSliceViewProj(viewProj, slice, eye);
    viewData[16] = eye[0];
    viewData[17] = eye[1];
    viewData[18] = eye[2];
    viewData[19] = land?.geometry.treelineY ?? 1;
    device.queue.writeBuffer(viewBuffer, 0, viewData);
    const pass = ctx.encoder.beginRenderPass({
      label: 'horizon-panorama',
      colorAttachments: [
        // A new bake clears the whole back texture; its later slices keep what is in.
        { view: views[1 - front]!, loadOp: slice === 0 ? 'clear' : 'load', clearValue: { r: 0, g: 0, b: 0, a: 0 }, storeOp: 'store' },
      ],
      depthStencilAttachment: { view: depthView, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard' },
    });
    pass.setViewport(slice * sliceWidth, 0, sliceWidth, height, 0, 1);
    pass.setScissorRect(slice * sliceWidth, 0, sliceWidth, height);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, frameBindGroup);
    // Only the kit standing still (no boats), only the cells inside the slice.
    scenery.forEachShadowCasterIn(
      viewProj,
      (m, runs, runCount) => {
        let cached = meshBindGroups.get(m.id);
        if (!cached || cached.buffer !== m.instanceBuffer || cached.offset !== m.instanceOffset) {
          cached = {
            buffer: m.instanceBuffer,
            offset: m.instanceOffset,
            bindGroup: device.createBindGroup({
              label: `horizon-panorama:${m.id}`,
              layout: meshLayout,
              entries: [{ binding: 0, resource: { buffer: m.instanceBuffer, offset: m.instanceOffset, size: m.instanceSize } }],
            }),
          };
          meshBindGroups.set(m.id, cached);
        }
        pass.setBindGroup(1, cached.bindGroup);
        pass.setVertexBuffer(0, m.positionBuffer);
        pass.setVertexBuffer(1, m.normalBuffer);
        pass.setVertexBuffer(2, m.colorBuffer);
        pass.setIndexBuffer(m.indexBuffer, m.indexFormat);
        for (let r = 0; r < runCount; r += 1) {
          pass.drawIndexed(m.indexCount, runs[r * 2 + 1]!, 0, 0, runs[r * 2]!);
          stats.draws += 1;
        }
      },
      'static',
    );
    if (land) {
      pass.setPipeline(land.pipeline);
      land.geometry.drawTiles(pass, { viewProj, camPos: viewData.subarray(16, 19) });
    }
    pass.end();
    stats.slices += 1;
  };

  return {
    stats,
    connect(water) {
      receiver = water;
    },
    update({ boatX: x, boatZ: z, dt }) {
      boatX = x;
      boatZ = z;
      pendingDt += dt;
      placed = true;
      if (finished) {
        live = finished;
        finished = null;
        flip = true;
      }
      return live;
    },
    pass: {
      name: 'horizon-panorama',
      encode(ctx: FrameContext) {
        if (disposed || !placed) return;
        if (flip) {
          front = 1 - front;
          receiver?.setPanorama?.(views[front]!);
          flip = false;
        }
        if (finished) return;
        const step = panoramaSchedule(state, { x: boatX, z: boatZ, dt: pendingDt, casterVersion: scenery.staticCasterVersion });
        pendingDt = 0;
        if (!step) return;
        bakeSlice(ctx, step.slice, step.x, step.z);
        if (step.completes) {
          const eye = panoramaEye(step.x, step.z);
          finished = { eyeX: eye[0], eyeY: eye[1], eyeZ: eye[2] };
          stats.bakes += 1;
        }
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        for (const t of colour) t.destroy();
        depth.destroy();
        viewBuffer.destroy();
        meshBindGroups.clear();
      },
    },
  };
};
