/// <reference types="@webgpu/types" />
/**
 * #1602 — the water's response to the boats, per frame: the Kelvin wedge
 * behind the player's stern (FR1) and, from medium up, the blade-ripple
 * height field (FR2) that every boat's blade extractions push (FR3). Kept
 * out of `rideScene.ts` (wiring only, #1141): the scene builds one, puts its
 * pass before the water, connects the water pass, and each frame hands its
 * `update` result to `writeWaterFx`.
 */
import type { FrameContext, Pass } from './frameGraph';
import { computePipelineAsync } from './pipelineAsync';
import { tierCapsFor } from './tierCaps';
import { createHorizonPanorama, type PanoramaReceiver, type PanoramaSources } from './horizonPanorama';
import { createWaterSpectrum, type SpectrumReceiver } from './waterSpectrum';
import type { PanoramaFx } from '../plan/horizonPanorama';
import type { PuddleDecalState } from './puddleDecals';
import { kelvinFxFor, type KelvinFx } from '../plan/kelvinWake';
import { buildShoreField, canopyDiscs, type CanopyDisc, type ShoreGeometry } from '../plan/shoreField';

/** #1601 — the kit trees and sprite flora that shade the water, read when it connects. */
export type CanopySource = () => Parameters<typeof canopyDiscs>;
import {
  bladeImpulsesSince,
  packRippleStep,
  rippleOriginFor,
  RIPPLE_EXPORT_WGSL,
  RIPPLE_EXTENT_M,
  RIPPLE_HULL_DEPTH_M,
  RIPPLE_HULL_RADIUS_M,
  RIPPLE_MAX_STEPS_PER_FRAME,
  RIPPLE_STEP_S,
  RIPPLE_STEP_UNIFORM_BYTES,
  RIPPLE_STEP_WGSL,
  type RippleImpulse,
} from '../plan/rippleField';

/** #1602 FR2 — where the water finds the ripple patch (`packWaterFx`). */
export interface RippleFx {
  originX: number;
  originZ: number;
  extent: number;
}

/** #1601 — where the water finds the shoreline field (`packWaterFx`). */
export interface ShoreFieldFx {
  originX: number;
  originZ: number;
  extent: number;
}

/** A water pass that can sample the ripple patch and the shoreline field. */
export interface RippleReceiver {
  setRippleInput(view: GPUTextureView): void;
  setShoreField(view: GPUTextureView): void;
  readonly footprint: ShoreGeometry;
}

export interface WaterMotionFrame {
  boatX: number;
  boatZ: number;
  heading: number;
  speedMps: number;
  intensity: number;
  moving: boolean;
  dt: number;
}

export interface WaterMotion {
  /** The ripple compute pass (null below medium). */
  readonly pass: Pass | null;
  /** Every pass, in order (#1600 panorama bake, then the ripples); they go before the water. */
  readonly passes: readonly Pass[];
  /** Hand the ripple patch and the panorama to the water pass, and bake its shoreline field (#1601). */
  connect(water: Partial<RippleReceiver & PanoramaReceiver & SpectrumReceiver>): void;
  /** This frame's wedge, patch, field and panorama, for `writeWaterFx`. */
  update(frame: WaterMotionFrame): { kelvin: KelvinFx | null; ripple: RippleFx | null; shore: ShoreFieldFx | null; panorama: PanoramaFx | null };
  dispose(): void;
}

type ShoreMotion = Omit<WaterMotion, 'passes' | 'update'> & { update(frame: WaterMotionFrame): { kelvin: KelvinFx | null; ripple: RippleFx | null; shore: ShoreFieldFx | null } };

/** #1601 AC3 — what the last shoreline bake cost, for the PR record and telemetry. */
export const shoreFieldStats = { size: 0, bakeMs: 0, bytes: 0 };

const WORKGROUP = 8;

type RippleMotion = Omit<WaterMotion, 'passes' | 'update' | 'dispose'> & { update(frame: WaterMotionFrame): { kelvin: KelvinFx | null; ripple: RippleFx | null } };

/**
 * #1601 — wraps the ripple motion with the shoreline field: baked once from
 * the water pass's own triangles and the canopy when the water connects.
 */
const withShoreField = (device: GPUDevice, tier: string, canopy: () => readonly CanopyDisc[], motion: RippleMotion, maxSize: number | undefined): ShoreMotion => {
  const tierSize = tierCapsFor(tier).shoreFieldSize;
  const size = maxSize === undefined ? tierSize : Math.min(tierSize, maxSize);
  let shore: ShoreFieldFx | null = null;
  let texture: GPUTexture | null = null;
  return {
    pass: motion.pass,
    connect(water) {
      motion.connect(water);
      if (size === 0 || !water.footprint || !water.setShoreField || texture) return;
      const t0 = performance.now();
      const field = buildShoreField({ size, water: [water.footprint], canopy: canopy() });
      if (!field) return;
      texture = device.createTexture({ label: 'shore-field', size: { width: size, height: size }, format: 'rg8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      device.queue.writeTexture({ texture }, field.data, { bytesPerRow: size * 2 }, { width: size, height: size });
      water.setShoreField(texture.createView());
      shore = { originX: field.originX, originZ: field.originZ, extent: field.extent };
      Object.assign(shoreFieldStats, { size, bakeMs: performance.now() - t0, bytes: field.data.byteLength });
    },
    update: (f) => ({ ...motion.update(f), shore }),
    dispose() {
      motion.pass?.dispose?.();
      texture?.destroy();
    },
  };
};

export interface WaterMotionOptions {
  /**
   * Caps the shoreline field's size below the tier's (never raises it); 0
   * bakes none. Under Stryker a 512² or 1024² bake in every whole-scene test
   * kept shoreField.ts's mutation shard running for hours (28 Dec).
   */
  readonly maxShoreFieldSize?: number;
}

/**
 * attach({ testMode }) bakes no shoreline field, so only its own tests
 * (shoreField.test.ts, waterMotion.test.ts) execute buildShoreField. A small
 * 32² bake still put every whole-scene test on each shoreField mutant (28 Dec).
 */
export const TEST_SHORE_FIELD_SIZE = 0;

/**
 * #1600 — the water's inputs from the scene: the ripples and shoreline field
 * (above) and, from medium up, the horizon panorama baked from `panorama`.
 */
export const createWaterMotion = (
  device: GPUDevice,
  tier: string | undefined,
  puddles: PuddleDecalState,
  canopySource: CanopySource = () => [[], []],
  panorama: PanoramaSources | null = null,
  /** `water-spectrum` — sum the wave set into the tiling slope texture the water samples. */
  spectrum = false,
  options: WaterMotionOptions = {},
): Promise<WaterMotion> =>
  Promise.all([
    createShoreMotion(device, tier, puddles, canopySource, options.maxShoreFieldSize),
    panorama ? createHorizonPanorama(device, tier, panorama) : Promise.resolve(null),
    spectrum ? createWaterSpectrum(device, tier) : Promise.resolve(null),
  ]).then(([motion, pano, spec]) => ({
    pass: motion.pass,
    passes: [...(pano ? [pano.pass] : []), ...(spec ? [spec.pass] : []), ...(motion.pass ? [motion.pass] : [])],
    connect(water) {
      motion.connect(water);
      pano?.connect(water);
      spec?.connect(water);
    },
    update: (f) => ({ ...motion.update(f), panorama: pano ? pano.update({ boatX: f.boatX, boatZ: f.boatZ, dt: f.dt }) : null }),
    dispose() {
      motion.dispose();
      pano?.pass.dispose();
      spec?.pass.dispose();
    },
  }));

const createShoreMotion = (
  device: GPUDevice,
  tier: string | undefined,
  puddles: PuddleDecalState,
  canopySource: CanopySource,
  maxShoreFieldSize: number | undefined,
): Promise<ShoreMotion> => {
  const t = tier ?? 'medium';
  const canopy = (): CanopyDisc[] => canopyDiscs(...canopySource());
  const n = tierCapsFor(t).rippleGridSize;
  if (n === 0) {
    return Promise.resolve(withShoreField(device, t, canopy, {
      pass: null,
      connect: () => undefined,
      update: (f) => ({ kelvin: f.moving ? kelvinFxFor(f.boatX, f.boatZ, f.heading, f.speedMps, f.intensity) : null, ripple: null }),
    }, maxShoreFieldSize));
  }
  const state = (label: string): GPUTexture =>
    device.createTexture({ label, size: { width: n, height: n }, format: 'rg32float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING });
  const states = [state('ripple-state-a'), state('ripple-state-b')] as const;
  const exported = device.createTexture({
    label: 'ripple-slope',
    size: { width: n, height: n },
    format: 'rgba16float',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
  });
  const stepModule = device.createShaderModule({ label: 'ripple-step', code: RIPPLE_STEP_WGSL });
  const exportModule = device.createShaderModule({ label: 'ripple-export', code: RIPPLE_EXPORT_WGSL });
  return Promise.all([
    computePipelineAsync(device, { label: 'ripple-step', layout: 'auto', compute: { module: stepModule, entryPoint: 'cs_step' } }),
    computePipelineAsync(device, { label: 'ripple-export', layout: 'auto', compute: { module: exportModule, entryPoint: 'cs_export' } }),
  ]).then(([stepPipeline, exportPipeline]) => withShoreField(device, t, canopy, buildRippleMotion(device, puddles, n, states, exported, stepPipeline, exportPipeline), maxShoreFieldSize));
};

const buildRippleMotion = (
  device: GPUDevice,
  puddles: PuddleDecalState,
  n: number,
  states: readonly [GPUTexture, GPUTexture],
  exported: GPUTexture,
  stepPipeline: GPUComputePipeline,
  exportPipeline: GPUComputePipeline,
): RippleMotion => {
  const cell = RIPPLE_EXTENT_M / n;
  // One uniform per sub-step: a buffer written twice before a submit holds only the last write.
  const stepUniforms = Array.from({ length: RIPPLE_MAX_STEPS_PER_FRAME }, (_, k) =>
    device.createBuffer({ label: `ripple-step-${k}`, size: RIPPLE_STEP_UNIFORM_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
  );
  const exportUniform = device.createBuffer({ label: 'ripple-export', size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const exportHeader = new ArrayBuffer(16);
  new DataView(exportHeader).setUint32(0, n, true);
  new DataView(exportHeader).setFloat32(4, cell, true);
  device.queue.writeBuffer(exportUniform, 0, exportHeader);
  const views = states.map((t) => t.createView());
  // stepGroups[k][src]: sub-step k reading state `src`, writing the other.
  const stepGroups = stepUniforms.map((u) =>
    [0, 1].map((src) =>
      device.createBindGroup({
        label: `ripple-step-${src}`,
        layout: stepPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: u } },
          { binding: 1, resource: views[src]! },
          { binding: 2, resource: views[1 - src]! },
        ],
      }),
    ),
  );
  const exportView = exported.createView();
  const exportGroups = [0, 1].map((src) =>
    device.createBindGroup({
      label: `ripple-export-${src}`,
      layout: exportPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: exportUniform } },
        { binding: 1, resource: views[src]! },
        { binding: 2, resource: exportView },
      ],
    }),
  );

  let current = 0; // the state holding the latest field
  let origin: [number, number] | null = null;
  let pendingSteps = 0;
  let clock = 0;
  let seenSpawns = puddles.spawnCount;
  const scratch = new ArrayBuffer(RIPPLE_STEP_UNIFORM_BYTES);
  const impulses: RippleImpulse[] = [];
  const groups = Math.ceil(n / WORKGROUP);
  let disposed = false;

  const pass: Pass = {
    name: 'ripple',
    encode(ctx: FrameContext) {
      if (disposed || pendingSteps === 0) return;
      const cp = ctx.encoder.beginComputePass({ label: 'ripple' });
      cp.setPipeline(stepPipeline);
      for (let k = 0; k < pendingSteps; k++) {
        cp.setBindGroup(0, stepGroups[k]![current]!);
        cp.dispatchWorkgroups(groups, groups);
        current = 1 - current;
      }
      cp.setPipeline(exportPipeline);
      cp.setBindGroup(0, exportGroups[current]!);
      cp.dispatchWorkgroups(groups, groups);
      cp.end();
      pendingSteps = 0;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const t of states) t.destroy();
      exported.destroy();
      for (const u of stepUniforms) u.destroy();
      exportUniform.destroy();
    },
  };

  return {
    pass,
    connect(water) {
      water.setRippleInput?.(exportView);
    },
    update(f) {
      const kelvin = f.moving ? kelvinFxFor(f.boatX, f.boatZ, f.heading, f.speedMps, f.intensity) : null;
      // Blade extractions since last frame, from every boat, and the stern's push.
      impulses.length = 0;
      bladeImpulsesSince(puddles.pool, puddles.size, puddles.cursor, puddles.spawnCount, seenSpawns, impulses);
      seenSpawns = puddles.spawnCount;
      if (kelvin && f.intensity > 0) {
        impulses.push({ x: kelvin.sternX, z: kelvin.sternZ, radius: RIPPLE_HULL_RADIUS_M, height: RIPPLE_HULL_DEPTH_M * f.intensity });
      }
      clock += Math.max(0, Number.isFinite(f.dt) ? f.dt : 0);
      const steps = Math.min(RIPPLE_MAX_STEPS_PER_FRAME, Math.floor(clock / RIPPLE_STEP_S));
      clock = steps === RIPPLE_MAX_STEPS_PER_FRAME ? 0 : clock - steps * RIPPLE_STEP_S;
      const next = rippleOriginFor(f.boatX, f.boatZ, n);
      if (steps > 0) {
        for (let k = 0; k < steps; k++) {
          // The first sub-step scrolls and takes the marks; the rest only step.
          const shift: [number, number] =
            k === 0 && origin ? [Math.round((next[0] - origin[0]) / cell), Math.round((next[1] - origin[1]) / cell)] : [0, 0];
          device.queue.writeBuffer(stepUniforms[k]!, 0, packRippleStep(scratch, next, cell, shift, n, k === 0 ? impulses : []));
        }
        origin = next;
        pendingSteps = steps;
      }
      return { kelvin, ripple: origin ? { originX: origin[0], originZ: origin[1], extent: RIPPLE_EXTENT_M } : null };
    },
  };
};
