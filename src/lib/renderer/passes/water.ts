/// <reference types="@webgpu/types" />

import { waterSlopeCrestedWgsl } from '../plan/waterWaves';
import { HULL_CONTACT_WGSL } from '../plan/hullContact';
import type { FrameContext, Pass } from '../engine/frameGraph';
import type { GraphicsFeatureFlags } from '../../scene/graphicsFeatures';
import type { RouteCurve } from '../math/curve';
import {
  HORIZON_BLEND,
  HORIZON_HAZE_WGSL,
  SKY_COLOUR_WGSL,
  WORLD_CLOUDS_WGSL,
  AERIAL_FOG_WGSL,
  WATER_SURFACE_WGSL,
  SAMPLE_SHADOW_WGSL,
  SHADOW_UNIFORMS_WGSL,
} from '../engine/shaderSnippets';
import { buildWaterStrip, openStripSides, type WaterEdges } from '../plan/waterStrip';
import { appendBasinDiscsToStrip } from '../plan/basinFootprint';
import { WATER_EFFECTS_WGSL, WAKE_TRAIL_POINTS, packWakeTrail, type WakeTrail } from '../plan/waterEffects';
import waterWgsl from './water.wgsl?raw';

import type { ShadowResources } from './bank';
import { renderPipelineAsync } from '../engine/pipelineAsync';
import { sceneMultisample } from '../engine/msaa';
import { WATER_SSR_WGSL } from '../plan/waterSsr';
import { WATER_SWELL_WGSL } from '../plan/waterSwell';
import { WATER_RIPPLES_WGSL } from '../plan/waterRipples';

/** The WGSL constants the graphics-overhaul flags compile to in `water.wgsl`. */
export const waterFeatureWgsl = (graphics: GraphicsFeatureFlags | undefined): string =>
  `const WATER_SHORELINE: bool = ${graphics?.['water-shoreline'] === true};\n` +
  `const WATER_DETAIL: bool = ${graphics?.['water-detail'] === true};\n` +
  `const WATER_BODY_NATURAL: bool = ${graphics?.['water-body'] === true};\n` +
  `const WATER_CAUSTICS: bool = ${graphics?.['water-caustics'] === true};\n` +
  `const WATER_HULL_CONTACT: bool = ${graphics?.['hull-contact'] === true};\n` +
  `const WATER_CAPILLARY: bool = ${graphics?.['water-capillary'] === true};\n` +
  `const WATER_SHORT_CRESTS: bool = ${graphics?.['water-short-crests'] === true};\n` +
  `const WATER_SCATTER: bool = ${graphics?.['water-scatter'] === true};\n` +
  `const WATER_FINE_RIPPLES: bool = ${graphics?.['water-fine-ripples'] === true};\n` +
  `const WATER_CREST_RIPPLES: bool = ${graphics?.['water-crest-ripples'] === true};\n` +
  `const WATER_SOFT_FOAM: bool = ${graphics?.['shore-foam-soft'] === true};\n` +
  `const WATER_CLOUDS_COARSE: bool = ${graphics?.['water-clouds-coarse'] === true};\n` +
  `const WATER_SSR_CULL: bool = ${graphics?.['water-ssr-cull'] === true};\n` +
  `const WATER_FAR_CALM: bool = ${graphics?.['water-far-calm'] === true};\n` +
  `const WATER_DIFFUSE_LIGHT: bool = ${graphics?.['water-diffuse-light'] === true};\n` +
  `const WATER_CAUSTICS_WARP: bool = ${graphics?.['water-caustics-warp'] === true};\n` +
  `const WATER_SSR_REACH: bool = ${graphics?.['water-ssr-reach'] === true};\n` +
  `const WATER_SSR_SIDES: bool = ${graphics?.['water-ssr-sides'] === true};\n` +
  `const WATER_SSR_CONTACT: bool = ${graphics?.['water-ssr-contact'] === true};\n` +
  `const WATER_SCATTER_GRAZE: bool = ${graphics?.['water-scatter-graze'] === true};\n` +
  `const WATER_GLINT_SMOOTH: bool = ${graphics?.['water-glint-smooth'] === true};\n` +
  `const WATER_GLINT_CRESTS: bool = ${graphics?.['water-glint-crests'] === true};\n` +
  `const WATER_CAUSTICS_SHALLOW: bool = ${graphics?.['water-caustics-shallow'] === true};\n` +
  `const WATER_FLAT_STRIP: bool = ${graphics?.['water-flat-strip'] === true};\n` +
  `const WATER_GLINT: bool = ${graphics?.['water-glint'] === true};\n` +
  // `sky-world` — the water mirrors the sky's cloud deck.
  `const WATER_CLOUDS: bool = ${graphics?.['sky-world'] === true};\n`;

/** What both water passes (strip and #493 lake polygons) are fed besides geometry. */
export interface WaterSurfaceOptions {
  device: GPUDevice;
  format: GPUTextureFormat;
  frameUniforms: GPUBuffer;
  /** #730 VP-12 — the conditions lighting block (`packFrameLighting`). */
  lightingUniforms: GPUBuffer;
  /** #894 — the water effects block (`packWaterFx`), written each frame. */
  fxUniforms: GPUBuffer;
  shadow: ShadowResources;
  /** Graphics-overhaul flags (docs/graphics-roadmap.md); omitted = all off. */
  graphics?: GraphicsFeatureFlags | undefined;
}

export interface WaterPassOptions extends WaterSurfaceOptions {
  /**
   * Route curve the water follows. Null → straight-line smoke fallback.
   */
  curve?: RouteCurve | null;
  /**
   * Per-progress shore widths (scene units). Omitted → symmetric fallback
   * (`halfWidth`), which is the pre-#549 behaviour.
   */
  edgesForProgress?: (progress: number) => WaterEdges;
  /**
   * `water-open-edges` — whether a point is on the route's water: a strip
   * side whose water carries on past its edge loses its bank (`openStripSides`).
   */
  openWater?: ((x: number, z: number) => boolean) | undefined;
}

/** #894 FR4 — the river water pass, which can sample a capture of the frame for reflections. */
export interface WaterPass extends Pass {
  /** Bind the reflection capture (`waterSsrCapture`); the 1×1 stand-in until then. */
  setReflectionInputs(colour: GPUTextureView, depth: GPUTextureView): void;
}

/**
 * #894 / #1134 — `WaterFx` in `water.wgsl`: flags, then the per-type body
 * tint (rgb multiplier + still-water flag in w), then the wake trail.
 */
export const WATER_FX_FLOATS = 4 /* flags */ + 4 /* tint */ + WAKE_TRAIL_POINTS * 4 + 4 /* finish */ + 4 /* finishBand */ + 4 /* hull */;

/** #1183 FR4 — depth of the chequered band before the finish line, metres. */
export const FINISH_BAND_DEPTH_M = 5;
/** #1183 D2 — side of one red or white square, metres. */
export const FINISH_BAND_CELL_M = 1;

/** #1183 FR4 — the finish line the water paints its chequered band before. */
export interface FinishLineFx {
  /** A point on the line (the route's end), scene XZ. */
  x: number;
  z: number;
  /** Unit course direction across the line, scene XZ. */
  dirX: number;
  dirZ: number;
}

export const createWaterFxBuffer = (device: GPUDevice): GPUBuffer =>
  device.createBuffer({ label: 'water-fx', size: WATER_FX_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

/** #1134 FR4 — per-type look passed to `packWaterFx`. */
export interface WaterTypeFx {
  /** Body-colour multiplier (component-wise). */
  tint: readonly [number, number, number];
  /** 1 for still-water types (lake, reservoir, open water) — suppresses the shore foam (FR3). */
  still: 0 | 1;
}

/** The pre-#1134 default: no tint, moving water, so the shore foam still shows. */
export const DEFAULT_WATER_TYPE_FX: WaterTypeFx = { tint: [1, 1, 1], still: 0 };

/** #1183 FR4 — the finish line at the route's end, or null without a route. */
export const finishLineFor = (curve: RouteCurve | null, progress = 1): FinishLineFx | null => {
  if (!curve || curve.length < 2) return null;
  // #1410 (RR-13) — a race's finish sits at its distance, not the route end.
  const { position, tangent } = curve.sample(Math.min(1, Math.max(0, progress)));
  const tx = tangent[0] ?? 0;
  const tz = tangent[2] ?? 0;
  const len = Math.hypot(tx, tz);
  if (!(len > 0)) return null;
  return { x: position[0] ?? 0, z: position[2] ?? 0, dirX: tx / len, dirZ: tz / len };
};

/** Packs the tier's water effects and the boat's wake trail into `out` (`WATER_FX_FLOATS` long). */
export const packWaterFx = (
  out: Float32Array,
  wake: boolean,
  glitter: boolean,
  trail: WakeTrail,
  now: number,
  /** #894 FR4 — SSR on; `'kit'` (`water-reflections`): the kit is in the capture too. */
  reflections: boolean | 'kit' = false,
  type: WaterTypeFx = DEFAULT_WATER_TYPE_FX,
  finish: FinishLineFx | null = null,
  /** `hull-contact` — the boat's waterline pose (`heading` as the wake's: axis = (sin, cos)). */
  hull: { x: number; z: number; heading: number } | null = null,
): Float32Array => {
  out[0] = wake ? 1 : 0;
  out[1] = glitter ? 1 : 0;
  out[2] = reflections === false ? 0 : 1;
  out[3] = reflections === 'kit' ? 1 : 0;
  out[4] = type.tint[0];
  out[5] = type.tint[1];
  out[6] = type.tint[2];
  out[7] = type.still;
  packWakeTrail(trail, now, out, 8);
  const f = 8 + WAKE_TRAIL_POINTS * 4;
  out[f] = finish?.x ?? 0;
  out[f + 1] = finish?.z ?? 0;
  out[f + 2] = finish?.dirX ?? 0;
  out[f + 3] = finish?.dirZ ?? 0;
  out[f + 4] = FINISH_BAND_DEPTH_M;
  out[f + 5] = FINISH_BAND_CELL_M;
  out[f + 6] = finish ? 1 : 0;
  out[f + 7] = 0;
  out[f + 8] = hull?.x ?? 0;
  out[f + 9] = hull?.z ?? 0;
  out[f + 10] = hull ? Math.sin(hull.heading) : 0;
  out[f + 11] = hull ? Math.cos(hull.heading) : 0;
  return out;
};

export const createWaterPass = async ({
  device,
  format,
  frameUniforms,
  lightingUniforms,
  fxUniforms,
  shadow,
  graphics,
  curve = null,
  edgesForProgress,
  openWater,
}: WaterPassOptions): Promise<WaterPass> => {
  // #748 FR1 / D2-a — turning basins drawn as discs appended to the same
  // water-strip buffers. One `drawIndexed` covers strip + both basins.
  const built = buildWaterStrip(curve, { edgesForProgress });
  const stripOnly = openWater ? openStripSides(built, openWater) : built;
  const geom = appendBasinDiscsToStrip(stripOnly, curve ?? null, edgesForProgress ? { edgesForProgress } : {});
  return createWaterSurfacePass({ device, format, frameUniforms, lightingUniforms, fxUniforms, shadow, graphics }, geom, 'water');
};

/** The water's geometry: XYZ positions, per-vertex (left, right) shore distances, triangles. */
export interface WaterSurfaceGeometry {
  positions: Float32Array;
  shore: Float32Array;
  indices: Uint16Array | Uint32Array;
}

/**
 * One water program for every water body (#493 FR4): the strip and the lake
 * polygons differ only in their geometry, so both are drawn here.
 */
export const createWaterSurfacePass = async (
  { device, format, frameUniforms, lightingUniforms, fxUniforms, shadow, graphics }: WaterSurfaceOptions,
  geom: WaterSurfaceGeometry,
  label: string,
): Promise<WaterPass> => {
  const code = waterFeatureWgsl(graphics) + waterSlopeCrestedWgsl() + SHADOW_UNIFORMS_WGSL + SAMPLE_SHADOW_WGSL + HORIZON_HAZE_WGSL + SKY_COLOUR_WGSL + WORLD_CLOUDS_WGSL + AERIAL_FOG_WGSL + WATER_SURFACE_WGSL + WATER_EFFECTS_WGSL + WATER_SSR_WGSL + WATER_SWELL_WGSL + WATER_RIPPLES_WGSL + HULL_CONTACT_WGSL + waterWgsl;
  const module = device.createShaderModule({ label, code });
  const pipeline = await renderPipelineAsync(device, {
    multisample: sceneMultisample(device),
    label,
    layout: 'auto',
    vertex: {
      module,
      entryPoint: 'vs_main',
      buffers: [
        {
          arrayStride: 12,
          attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }],
        },
        {
          arrayStride: 8,
          attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x2' }],
        },
      ],
    },
    fragment: { module, entryPoint: 'fs_main', targets: [{ format, blend: HORIZON_BLEND }] },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: {
      depthWriteEnabled: true,
      depthCompare: 'less',
      format: 'depth32float',
    },
  });
  const bindGroup = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: frameUniforms } },
      { binding: 1, resource: { buffer: lightingUniforms } },
      { binding: 2, resource: { buffer: fxUniforms } },
    ],
  });
  const shadowBindGroup = device.createBindGroup({
    label: 'water-shadow',
    layout: pipeline.getBindGroupLayout(1),
    entries: [
      { binding: 0, resource: { buffer: shadow.uniforms } },
      { binding: 1, resource: shadow.atlasView },
      { binding: 2, resource: shadow.cmpSampler },
    ],
  });

  // #894 FR4 — the reflection inputs: 1×1 stand-ins until a capture binds.
  const standIn = (label: string, f: GPUTextureFormat): GPUTexture =>
    device.createTexture({ label, size: { width: 1, height: 1 }, format: f, usage: GPUTextureUsage.TEXTURE_BINDING });
  const standInColour = standIn('water-ssr-colour-standin', 'rgba8unorm');
  const standInDepth = standIn('water-ssr-depth-standin', 'r32float');
  const reflectionGroup = (colour: GPUTextureView, depth: GPUTextureView): GPUBindGroup =>
    device.createBindGroup({
      label: 'water-ssr',
      layout: pipeline.getBindGroupLayout(2),
      entries: [
        { binding: 0, resource: colour },
        { binding: 1, resource: depth },
      ],
    });
  let reflectionBindGroup = reflectionGroup(standInColour.createView(), standInDepth.createView());

  const positionBuffer = device.createBuffer({
    label: 'water-pos',
    size: geom.positions.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(positionBuffer, 0, geom.positions as BufferSource);
  const shoreBuffer = device.createBuffer({
    label: 'water-shore',
    size: geom.shore.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(shoreBuffer, 0, geom.shore as BufferSource);
  const indexBuffer = device.createBuffer({
    label: 'water-idx',
    size: geom.indices.byteLength,
    usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(indexBuffer, 0, geom.indices as BufferSource);

  let disposed = false;
  return {
    setReflectionInputs(colour: GPUTextureView, depth: GPUTextureView) {
      reflectionBindGroup = reflectionGroup(colour, depth);
    },
    name: label,
    encode(ctx: FrameContext) {
      if (disposed) return;
      const pass = ctx.encoder.beginRenderPass({
        label,
        colorAttachments: [
          {
            view: ctx.swapView,
            loadOp: 'load',
            storeOp: 'store',
          },
        ],
        depthStencilAttachment: {
          view: ctx.depthView,
          depthLoadOp: 'load',
          depthStoreOp: 'store',
        },
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.setBindGroup(1, shadowBindGroup);
      pass.setBindGroup(2, reflectionBindGroup);
      pass.setVertexBuffer(0, positionBuffer);
      pass.setVertexBuffer(1, shoreBuffer);
      pass.setIndexBuffer(indexBuffer, geom.indices instanceof Uint32Array ? 'uint32' : 'uint16');
      pass.drawIndexed(geom.indices.length);
      pass.end();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      standInColour.destroy();
      standInDepth.destroy();
      positionBuffer.destroy();
      shoreBuffer.destroy();
      indexBuffer.destroy();
    },
  };
};
