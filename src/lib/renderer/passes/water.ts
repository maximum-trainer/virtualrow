/// <reference types="@webgpu/types" />

import type { FrameContext, Pass } from '../engine/frameGraph';
import type { RouteCurve } from '../math/curve';
import { buildWaterStrip, openStripSides, skirtStrip, type WaterEdges } from '../plan/waterStrip';
import { appendBasinDiscsToStrip } from '../plan/basinFootprint';
import { WAKE_TRAIL_POINTS, packWakeTrail, type WakeTrail } from '../plan/waterEffects';
import type { KelvinFx } from '../plan/kelvinWake';
import type { RippleFx, ShoreFieldFx } from '../engine/waterMotion';
import type { ShoreGeometry } from '../plan/shoreField';
import type { PanoramaFx } from '../plan/horizonPanorama';

import type { ShadowResources } from './bank';
import { createWaterBindings, createWaterPipeline } from './waterProgram';
import type { GraphicsFeatureFlags } from '../../scene/graphicsFeatures';

export { waterFeatureWgsl } from './waterProgram';

export interface WaterPassOptions {
  device: GPUDevice;
  format: GPUTextureFormat;
  frameUniforms: GPUBuffer;
  /** #730 VP-12 — the conditions lighting block (`packFrameLighting`). */
  lightingUniforms: GPUBuffer;
  /** #894 — the water effects block (`packWaterFx`), written each frame. */
  fxUniforms: GPUBuffer;
  shadow: ShadowResources;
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
  /** Graphics-overhaul flags (docs/graphics-roadmap.md); omitted = all off. */
  graphics?: GraphicsFeatureFlags | undefined;
}

/** #894 FR4 — the river water pass, which can sample a capture of the frame for reflections. */
export interface WaterPass extends Pass {
  /** Bind the reflection capture (`waterSsrCapture`); the 1×1 stand-in until then. */
  setReflectionInputs(colour: GPUTextureView, depth: GPUTextureView): void;
  /** #1602 FR2 — bind the blade-ripple patch (`waterMotion`); a flat stand-in until then. */
  setRippleInput(view: GPUTextureView): void;
  /** #1601 — bind the shoreline field (`waterMotion`); a stand-in until then. */
  setShoreField(view: GPUTextureView): void;
  /** #1600 — bind the live horizon panorama (`waterMotion`); a clear stand-in until then. */
  setPanorama(view: GPUTextureView): void;
  /** `water-spectrum` — bind the wave tile (`waterMotion`); the trains until then. */
  setSpectrum(view: GPUTextureView): void;
  /** #1601 — the triangles this pass draws, for the shoreline field. */
  readonly footprint: ShoreGeometry;
}

/**
 * #894 / #1134 — `WaterFx` in `water.wgsl`: flags, then the per-type body
 * tint (rgb multiplier + still-water flag in w), then the wake trail.
 */
export const WATER_FX_FLOATS = 4 /* flags */ + 4 /* tint */ + WAKE_TRAIL_POINTS * 4 + 4 /* finish */ + 4 /* finishBand */ + 8 /* #1602 kelvin */ + 4 /* #1602 ripple */ + 4 /* #1601 shore field */ + 4 /* #1600 panorama */ + 4 /* hull-contact */;

export type { KelvinFx } from '../plan/kelvinWake';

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
  kelvin: KelvinFx | null = null,
  ripple: RippleFx | null = null,
  shoreField: ShoreFieldFx | null = null,
  panorama: PanoramaFx | null = null,
  /** `hull-contact` — the boat's waterline pose (`heading` as the wake's: axis = (sin, cos)). */
  hull: { x: number; z: number; heading: number } | null = null,
): Float32Array => {
  out[0] = wake ? 1 : 0;
  out[1] = glitter ? 1 : 0;
  out[2] = reflections ? 1 : 0;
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
  // #1602 FR1 — `kelvin` (stern xy, direction zw), `kelvinB` (speed, intensity, slope scale, on).
  const k = f + 8;
  out[k] = kelvin?.sternX ?? 0;
  out[k + 1] = kelvin?.sternZ ?? 0;
  out[k + 2] = kelvin?.dirX ?? 0;
  out[k + 3] = kelvin?.dirZ ?? 0;
  out[k + 4] = kelvin?.speedMps ?? 0;
  out[k + 5] = kelvin?.intensity ?? 0;
  out[k + 6] = kelvin?.slopeScale ?? 0;
  out[k + 7] = kelvin && kelvin.intensity > 0 ? 1 : 0;
  // #1602 FR2 — `ripple`: the patch's corner (xy), side (z), on (w).
  out[k + 8] = ripple?.originX ?? 0;
  out[k + 9] = ripple?.originZ ?? 0;
  out[k + 10] = ripple?.extent ?? 1;
  out[k + 11] = ripple ? 1 : 0;
  // #1601 — `shoreField`: the field's corner (xy), side (z), on (w).
  out[k + 12] = shoreField?.originX ?? 0;
  out[k + 13] = shoreField?.originZ ?? 0;
  out[k + 14] = shoreField?.extent ?? 1;
  out[k + 15] = shoreField ? 1 : 0;
  // #1600 — `panorama`: the live bake's eye (xyz), on (w).
  out[k + 16] = panorama?.eyeX ?? 0;
  out[k + 17] = panorama?.eyeY ?? 0;
  out[k + 18] = panorama?.eyeZ ?? 0;
  out[k + 19] = panorama ? 1 : 0;
  // `hull-contact` — the boat's waterline: x, z, then its axis (sin, cos).
  out[k + 20] = hull?.x ?? 0;
  out[k + 21] = hull?.z ?? 0;
  out[k + 22] = hull ? Math.sin(hull.heading) : 0;
  out[k + 23] = hull ? Math.cos(hull.heading) : 0;
  return out;
};

export const createWaterPass = async ({
  device,
  format,
  frameUniforms,
  lightingUniforms,
  fxUniforms,
  shadow,
  curve = null,
  edgesForProgress,
  openWater,
  graphics,
}: WaterPassOptions): Promise<WaterPass> => {
  // #1599 FR1 — the program and bindings are shared with the lake pass.
  const pipeline = await createWaterPipeline(device, format, 'water', graphics);
  const bindings = createWaterBindings(device, pipeline, 'water', { frameUniforms, lightingUniforms, fxUniforms, shadow });

  // #748 FR1 / D2-a — turning basins drawn as discs appended to the same
  // water-strip buffers. One `drawIndexed` covers strip + both basins.
  const built = buildWaterStrip(curve, { edgesForProgress });
  const opened = openWater ? openStripSides(built, openWater) : built;
  // `water-skirt` — the strip reaches under each bank, closing the gap under its lip.
  const stripOnly = graphics?.['water-skirt'] === true ? skirtStrip(opened) : opened;
  const geom = appendBasinDiscsToStrip(stripOnly, curve ?? null, edgesForProgress ? { edgesForProgress } : {});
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
      bindings.setReflectionInputs(colour, depth);
    },
    setRippleInput(view: GPUTextureView) {
      bindings.setRippleInput(view);
    },
    setShoreField(view: GPUTextureView) {
      bindings.setShoreField(view);
    },
    setPanorama(view: GPUTextureView) {
      bindings.setPanorama(view);
    },
    setSpectrum(view: GPUTextureView) {
      bindings.setSpectrum(view);
    },
    footprint: { positions: geom.positions, indices: geom.indices },
    name: 'water',
    encode(ctx: FrameContext) {
      if (disposed) return;
      const pass = ctx.encoder.beginRenderPass({
        label: 'water',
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
      bindings.apply(pass);
      pass.setVertexBuffer(0, positionBuffer);
      pass.setVertexBuffer(1, shoreBuffer);
      pass.setIndexBuffer(indexBuffer, geom.indices instanceof Uint32Array ? 'uint32' : 'uint16');
      pass.drawIndexed(geom.indices.length);
      pass.end();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      bindings.dispose();
      positionBuffer.destroy();
      shoreBuffer.destroy();
      indexBuffer.destroy();
    },
  };
};
