/// <reference types="@webgpu/types" />
import { describe, expect, it, vi } from 'vitest';

import { makeMockDevice } from '../../__tests__/_mockWebGPU';
import { createWaterMotion, shoreFieldStats, TEST_SHORE_FIELD_SIZE } from '../waterMotion';
import { createPuddleDecalState, updatePuddleDecals } from '../puddleDecals';
import type { FrameContext } from '../frameGraph';
import { tierCapsFor } from '../tierCaps';
import { RIPPLE_EXTENT_M, RIPPLE_STEP_S } from '../../plan/rippleField';

/** #1602 — the wedge and the ripple patch, frame by frame. */

const frame = (over: Partial<Parameters<Awaited<ReturnType<typeof createWaterMotion>>['update']>[0]> = {}) => ({
  boatX: 5,
  boatZ: -20,
  heading: 0,
  speedMps: 4,
  intensity: 0.9,
  moving: true,
  dt: 1 / 60,
  ...over,
});

const encodeOnce = (device: ReturnType<typeof makeMockDevice>, pass: { encode(ctx: FrameContext): void }): void => {
  pass.encode({ encoder: device.createCommandEncoder() } as unknown as FrameContext);
};

describe('#1602 createWaterMotion', () => {
  it('below medium: the wedge only, no ripple pass (FR4: puddle decals stay)', async () => {
    const motion = await createWaterMotion(makeMockDevice(), 'low', createPuddleDecalState());
    expect(motion.pass).toBeNull();
    const out = motion.update(frame());
    expect(out.kelvin?.intensity).toBeCloseTo(0.9, 6);
    expect(out.ripple).toBeNull();
    expect(motion.update(frame({ moving: false })).kelvin).toBeNull();
  });

  it('from medium: steps the patch at a fixed rate and exports its slope once a frame', async () => {
    const device = makeMockDevice();
    const motion = await createWaterMotion(device, 'medium', createPuddleDecalState());
    expect(motion.pass).not.toBeNull();
    expect(device.__log.createdComputePipelines).toEqual(expect.arrayContaining(['ripple-step', 'ripple-export']));
    const out = motion.update(frame({ dt: 2 * RIPPLE_STEP_S + 1e-6 }));
    expect(out.ripple?.extent).toBe(RIPPLE_EXTENT_M);
    // The patch is centred on the boat, to the cell.
    expect(out.ripple!.originX + RIPPLE_EXTENT_M / 2).toBeCloseTo(5, 0);
    encodeOnce(device, motion.pass!);
    expect(device.__log.computeDispatches).toBe(3); // two steps + the export
    // Nothing more to do until time passes.
    encodeOnce(device, motion.pass!);
    expect(device.__log.computeDispatches).toBe(3);
  });

  it('never runs more than three steps however long the frame', async () => {
    const device = makeMockDevice();
    const motion = await createWaterMotion(device, 'high', createPuddleDecalState());
    motion.update(frame({ dt: 1 }));
    encodeOnce(device, motion.pass!);
    expect(device.__log.computeDispatches).toBe(4);
  });

  it('reads its grid size from tierCaps (#455 AC3: no inline tier strings)', async () => {
    for (const tier of ['basic', 'low', 'medium', 'high', 'extra-high']) {
      const motion = await createWaterMotion(makeMockDevice(), tier, createPuddleDecalState());
      expect(motion.pass !== null).toBe(tierCapsFor(tier).rippleGridSize > 0);
    }
  });

  it('hands the slope texture to the water pass', async () => {
    const motion = await createWaterMotion(makeMockDevice(), 'medium', createPuddleDecalState());
    const setRippleInput = vi.fn();
    motion.connect({ setRippleInput });
    expect(setRippleInput).toHaveBeenCalledTimes(1);
  });

  it('FR3: reads blade extractions from the shared puddle pool without draining it', async () => {
    const puddles = createPuddleDecalState();
    const motion = await createWaterMotion(makeMockDevice(), 'medium', puddles);
    const args = { boatKey: 'fleet-1', boatWorldX: 0, boatWorldZ: 0, boatHeadingRadians: 0, strokeAmplitude: 1, dtSeconds: 0 };
    updatePuddleDecals(puddles, { ...args, warpedPhase: 0.5 });
    updatePuddleDecals(puddles, { ...args, warpedPhase: 0.6 });
    expect(puddles.spawnCount).toBe(2);
    motion.update(frame());
    expect(puddles.spawnCount).toBe(2);
  });
});

/** #1601 — the shoreline field, baked once from the water's own triangles. */
const quad = {
  positions: new Float32Array([0, 0, 0, 100, 0, 0, 100, 0, 100, 0, 0, 100]),
  indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
};

describe('#1601 shoreline field', () => {
  it('low bakes a 512² field from the footprint and canopy, binds it, and reports it each frame', async () => {
    const device = makeMockDevice();
    const canopy = vi.fn(() => [[{ id: 'e01', instances: [{ position: [-3, 0, 50] as [number, number, number], scale: 1 }] }], []] as const);
    const motion = await createWaterMotion(device, 'low', createPuddleDecalState(), () => [[...canopy()[0]], []]);
    const setShoreField = vi.fn();
    motion.connect({ setShoreField, footprint: quad });
    motion.connect({ setShoreField, footprint: quad });
    expect(setShoreField).toHaveBeenCalledTimes(1);
    expect(canopy).toHaveBeenCalledTimes(1);
    expect(device.__log.createdTextures.map((t) => t.label)).toContain('shore-field');
    expect(shoreFieldStats.size).toBe(512);
    const shore = motion.update(frame()).shore!;
    expect(shore.extent).toBeGreaterThan(100);
    expect(shore.originX).toBeLessThan(0);
    motion.dispose();
  });

  it('a test harness can cap the field size, and basic still gets none', async () => {
    // attach({ testMode }) bakes none (TEST_SHORE_FIELD_SIZE): a 512² or 1024²
    // bake in every whole-scene test made the shoreField.ts mutation shard run for hours.
    const device = makeMockDevice();
    const motion = await createWaterMotion(device, 'extra-high', createPuddleDecalState(), undefined, null, false, { maxShoreFieldSize: 32 });
    const setShoreField = vi.fn();
    motion.connect({ setShoreField, footprint: quad });
    expect(setShoreField).toHaveBeenCalledTimes(1);
    expect(shoreFieldStats.size).toBe(32);
    motion.dispose();

    const basic = await createWaterMotion(makeMockDevice(), 'basic', createPuddleDecalState(), undefined, null, false, { maxShoreFieldSize: 32 });
    const none = vi.fn();
    basic.connect({ setShoreField: none, footprint: quad });
    expect(none).not.toHaveBeenCalled();

    const harness = await createWaterMotion(makeMockDevice(), 'extra-high', createPuddleDecalState(), undefined, null, false, { maxShoreFieldSize: TEST_SHORE_FIELD_SIZE });
    const off = vi.fn();
    harness.connect({ setShoreField: off, footprint: quad });
    expect(off).not.toHaveBeenCalled();
    expect(harness.update(frame()).shore).toBeNull();
  });

  it('basic gets no field (the shader keeps the per-vertex distance)', async () => {
    const device = makeMockDevice();
    const motion = await createWaterMotion(device, 'basic', createPuddleDecalState());
    const setShoreField = vi.fn();
    motion.connect({ setShoreField, footprint: quad });
    expect(setShoreField).not.toHaveBeenCalled();
    expect(motion.update(frame()).shore).toBeNull();
  });
});

describe('#1600 the panorama rides with the water motion', () => {
  const sources = () => ({
    frameUniforms: {} as GPUBuffer,
    lightingUniforms: {} as GPUBuffer,
    scenery: { staticCasterVersion: 0, forEachShadowCasterIn: vi.fn() },
  });

  it('from medium: the bake goes first, then the ripples, both before the water', async () => {
    const motion = await createWaterMotion(makeMockDevice(), 'medium', createPuddleDecalState(), undefined, sources());
    expect(motion.passes.map((p) => p.name)).toEqual(['horizon-panorama', motion.pass!.name]);
    const setPanorama = vi.fn();
    motion.connect({ setPanorama });
    const device = makeMockDevice();
    for (let i = 0; i < 9; i += 1) {
      motion.update(frame({ boatX: 0, boatZ: 0 }));
      for (const p of motion.passes) p.encode({ encoder: device.createCommandEncoder() } as unknown as FrameContext);
    }
    expect(motion.update(frame({ boatX: 0, boatZ: 0 })).panorama).not.toBeNull();
    expect(setPanorama).toHaveBeenCalledTimes(1);
  });

  it('low: no bake, the sky reflection stays (FR5)', async () => {
    const motion = await createWaterMotion(makeMockDevice(), 'low', createPuddleDecalState(), undefined, sources());
    expect(motion.passes).toEqual([]);
    expect(motion.update(frame()).panorama).toBeNull();
  });
});
