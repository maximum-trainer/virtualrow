/// <reference types="@webgpu/types" />
import { describe, expect, it, vi } from 'vitest';

import { makeMockDevice } from '../../__tests__/_mockWebGPU';
import { createHorizonPanorama, HORIZON_PANORAMA_SHADER_CODE } from '../horizonPanorama';
import type { FrameContext } from '../frameGraph';
import type { SceneryMeshSnapshot } from '../../passes/sceneryMesh';
import { PANORAMA_REBAKE_M, PANORAMA_SLICES } from '../../plan/horizonPanorama';

/** #1600 — the horizon panorama's bake, frame by frame. */

const buffer = (label: string): GPUBuffer => ({ label }) as unknown as GPUBuffer;

const fakeScenery = () => {
  const snapshot = {
    id: 'e01-oak',
    positionBuffer: buffer('pos'),
    normalBuffer: buffer('normal'),
    colorBuffer: buffer('colour'),
    indexBuffer: buffer('index'),
    indexFormat: 'uint16',
    indexCount: 36,
    instanceBuffer: buffer('inst'),
    instanceOffset: 0,
    instanceSize: 112 * 4,
    instanceCount: 4,
    castsShadow: true,
    uvBuffer: null,
    cutoutTexture: null,
  } satisfies SceneryMeshSnapshot;
  return {
    staticCasterVersion: 1,
    forEachShadowCasterIn: vi.fn((_vp: Float32Array, cb: (s: SceneryMeshSnapshot, runs: Uint32Array, n: number) => void, _which?: string) => {
      cb(snapshot, new Uint32Array([0, 3]), 1);
    }),
  };
};

const setup = async (tier = 'medium') => {
  const device = makeMockDevice();
  const scenery = fakeScenery();
  const pano = await createHorizonPanorama(device, tier, { frameUniforms: buffer('frame'), lightingUniforms: buffer('lighting'), scenery });
  return { device, scenery, pano };
};

const frame = (device: ReturnType<typeof makeMockDevice>, pano: NonNullable<Awaited<ReturnType<typeof createHorizonPanorama>>>, x = 0, z = 0) => {
  const fx = pano.update({ boatX: x, boatZ: z, dt: 1 / 60 });
  pano.pass.encode({ encoder: device.createCommandEncoder() } as unknown as FrameContext);
  return fx;
};

const bakePasses = (device: ReturnType<typeof makeMockDevice>) => device.__log.encoderPasses.filter((p) => p === 'horizon-panorama').length;

describe('#1600 horizon panorama', () => {
  it('FR5: none below medium', async () => {
    expect((await setup('low')).pano).toBeNull();
    expect((await setup('basic')).pano).toBeNull();
  });

  it('FR1: medium bakes into two 1024×128 band textures it swaps between', async () => {
    const { device, pano } = await setup('medium');
    expect(pano).not.toBeNull();
    expect(device.__log.createdTextures.map((t) => t.label)).toEqual(
      expect.arrayContaining(['horizon-panorama-0', 'horizon-panorama-1', 'horizon-panorama-depth']),
    );
  });

  it('FR2: one slice a frame; the water gets the bake, and its eye, only once every slice is in', async () => {
    const { device, scenery, pano } = await setup();
    const water = { setPanorama: vi.fn() };
    pano!.connect(water);
    const fxs = [];
    for (let i = 0; i < PANORAMA_SLICES; i += 1) fxs.push(frame(device, pano!));
    expect(bakePasses(device)).toBe(PANORAMA_SLICES);
    expect(fxs.every((f) => f === null)).toBe(true);
    expect(water.setPanorama).not.toHaveBeenCalled();
    // The next frame reports the eye and hands over the texture together.
    const fx = frame(device, pano!);
    expect(fx).toMatchObject({ eyeX: 0, eyeZ: 0 });
    expect(water.setPanorama).toHaveBeenCalledTimes(1);
    // Kit static casters only, with the lit vertex streams.
    expect(scenery.forEachShadowCasterIn).toHaveBeenCalledTimes(PANORAMA_SLICES);
    for (const call of scenery.forEachShadowCasterIn.mock.calls) expect(call[2]).toBe('static');
    expect(pano!.stats).toMatchObject({ bakes: 1, slices: PANORAMA_SLICES, draws: PANORAMA_SLICES });
    // Idle until the boat has gone far enough.
    for (let i = 0; i < 5; i += 1) frame(device, pano!, 0, -PANORAMA_REBAKE_M + 10);
    expect(bakePasses(device)).toBe(PANORAMA_SLICES);
    frame(device, pano!, 0, -PANORAMA_REBAKE_M - 10);
    expect(bakePasses(device)).toBe(PANORAMA_SLICES + 1);
  });

  it('the second bake lands in the other texture', async () => {
    const { device, pano } = await setup();
    const water = { setPanorama: vi.fn() };
    pano!.connect(water);
    for (let i = 0; i <= PANORAMA_SLICES; i += 1) frame(device, pano!);
    for (let i = 0; i <= PANORAMA_SLICES; i += 1) frame(device, pano!, 0, 500);
    expect(water.setPanorama).toHaveBeenCalledTimes(2);
    expect(water.setPanorama.mock.calls[0]![0]).not.toBe(water.setPanorama.mock.calls[1]![0]);
  });

  it('terrain-heightmap: draws the land beyond the bank into every slice, seen from the bake eye', async () => {
    const device = makeMockDevice();
    const drawTiles = vi.fn();
    const pano = await createHorizonPanorama(device, 'medium', {
      frameUniforms: buffer('frame'), lightingUniforms: buffer('lighting'), scenery: fakeScenery(), terrain: Promise.resolve({ drawTiles, treelineY: 800 }),
    });
    for (let i = 0; i < PANORAMA_SLICES; i += 1) frame(device, pano!, 5, 40);
    expect(drawTiles).toHaveBeenCalledTimes(PANORAMA_SLICES);
    const { camPos } = drawTiles.mock.calls[0]![1] as { camPos: Float32Array };
    expect([camPos[0], camPos[2]]).toEqual([5, 40]);
  });

  it('shades with the scene fog and haze snippets', () => {
    expect(HORIZON_PANORAMA_SHADER_CODE).toMatch(/fn applyFog/);
    expect(HORIZON_PANORAMA_SHADER_CODE).toMatch(/fn horizonAlpha/);
    expect(HORIZON_PANORAMA_SHADER_CODE).toMatch(/var<uniform> lighting/);
  });
});
