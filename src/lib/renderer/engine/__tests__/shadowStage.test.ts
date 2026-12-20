import { describe, expect, it } from 'vitest';
import { makeMockDevice } from '../../__tests__/_mockWebGPU';
import { createShadowStage } from '../shadowStage';
import { createShadowAtlas } from '../shadowAtlas';
import { createInstancePool } from '../../plan/instancePools';
// #890 FR3 — buildings no longer have a dedicated pool; the kit-mesh depth
// path casts their shadows alongside every other scene object.
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';

const makeAtlasOnMock = (device: ReturnType<typeof makeMockDevice>) =>
  createShadowAtlas(device, 512, 2);

const emptyTelemetry = () => ({
  cascades: 0,
  atlasSize: 0,
  drawsPerCascade: 0,
  lastSplits: [] as number[],
  draws: 0,
  triangles: 0,
  instances: 0,
  atlasBytes: 0,
});

describe('shadowStage (#566 P6, updated #890 FR3)', () => {
  it('builds the retained depth pipelines regardless of pool content', async () => {
    const device = makeMockDevice();
    const atlas = makeAtlasOnMock(device);
    const stage = await createShadowStage({
      device,
      atlas,
      scenePools: [],
      telemetry: emptyTelemetry(),
    });
    expect(stage.bank).toBeDefined();
    expect(stage.scenery).toBeDefined();
    stage.dispose();
  });

  it('is a no-op encode when the atlas has zero cascades armed', async () => {
    const device = makeMockDevice();
    const atlas = makeAtlasOnMock(device);
    const stage = await createShadowStage({
      device,
      atlas,
      scenePools: [],
      telemetry: emptyTelemetry(),
    });
    // payload.cascadeCount defaults to 0.
    const ctx = {
      device,
      encoder: device.createCommandEncoder(),
      swapView: {} as GPUTextureView,
      outputView: {} as GPUTextureView,
      depthView: {} as GPUTextureView,
      width: 1,
      height: 1,
      frame: {
        view: new Float32Array(16),
        proj: new Float32Array(16),
        viewProj: new Float32Array(16),
        camPos: new Float32Array(3),
        sunDir: new Float32Array(3),
        fog: new Float32Array(4),
        time: 0,
      } as unknown as import('../frameGraph').FrameUniforms,
      colorCleared: false,
      depthCleared: false,
    };
    stage.encode(ctx);
    expect(stage.telemetry.cascades).toBe(0);
    stage.dispose();
  });

  it('wires a charactersDepth path when a mesh + boat pass are passed in (#570 D7)', async () => {
    const device = makeMockDevice();
    const atlas = makeAtlasOnMock(device);
    const { buildBoatMesh } = await import('../../plan/boatMesh');
    const { createBoatPass } = await import('../../passes/boat');
    const frameUniforms = device.createBuffer({
      size: 256,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const mesh = buildBoatMesh();
    const boatPass = await createBoatPass({ device, format: 'bgra8unorm', frameUniforms, mesh });
    const stage = await createShadowStage({
      device,
      atlas,
      scenePools: [],
      charactersMesh: mesh,
      boatPass,
      telemetry: emptyTelemetry(),
    });
    expect(stage.characters).not.toBeNull();
    stage.dispose();
    boatPass.dispose();
  });

  it('skips the characters path when no mesh is passed (#570 D7-c basic/low)', async () => {
    const device = makeMockDevice();
    const atlas = makeAtlasOnMock(device);
    const stage = await createShadowStage({
      device,
      atlas,
      scenePools: [],
      charactersMesh: null,
      boatPass: null,
      telemetry: emptyTelemetry(),
    });
    expect(stage.characters).toBeNull();
    stage.dispose();
  });

  it('passes the bank curve + edges through to the bank depth pipeline (#549)', async () => {
    const device = makeMockDevice();
    const atlas = makeAtlasOnMock(device);
    const curve = new RouteCurve(
      [vec3(0, 0, 0), vec3(0, 0, -500), vec3(0, 0, -1000)],
      false,
    );
    const stage = await createShadowStage({
      device,
      atlas,
      scenePools: [],
      telemetry: emptyTelemetry(),
      bankCurve: curve,
      bankEdgesForProgress: () => ({ left: 10, right: 10 }),
    });
    expect(stage.bank.indexCount).toBeGreaterThan(40 * 6 * 2);
    stage.dispose();
  });

  it('counts this frame\'s shadow draws, triangles and instances, and zeroes them when unarmed (#737 FR2)', async () => {
    const device = makeMockDevice();
    const atlas = makeAtlasOnMock(device);
    const pool = createInstancePool(device, {
      kind: 'foliage',
      speciesIndex: 0,
      chunkIndex: 0,
      positions: new Float32Array([0, 0, 0, 1, 0, 1]),
      bounds: { cx: 0, cy: 0, cz: 0, radius: 1 },
    });
    const stage = await createShadowStage({
      device,
      atlas,
      scenePools: [pool],
      telemetry: emptyTelemetry(),
    });
    const ctx = {
      device,
      encoder: device.createCommandEncoder(),
      swapView: {} as GPUTextureView,
      outputView: {} as GPUTextureView,
      depthView: {} as GPUTextureView,
      width: 1,
      height: 1,
      frame: {} as unknown as import('../frameGraph').FrameUniforms,
      colorCleared: false,
      depthCleared: false,
    };
    stage.payload.cascadeCount = 2;
    stage.payload.cascades[0] = { viewProj: new Float32Array(16) };
    stage.payload.cascades[1] = { viewProj: new Float32Array(16) };
    stage.encode(ctx);
    // #890 FR3 — per cascade: the bank (1 draw, 1 instance) + one scenery-pool
    // draw (2 instances). The retired buildings pass accounted for one draw
    // and three instances per cascade; those are handled by the kit-mesh
    // depth path now.
    expect(stage.telemetry.draws).toBe(4);
    expect(stage.telemetry.instances).toBe(6);
    expect(stage.telemetry.triangles).toBeGreaterThan(0);
    stage.payload.cascadeCount = 0;
    stage.encode(ctx);
    expect(stage.telemetry.draws).toBe(0);
    expect(stage.telemetry.triangles).toBe(0);
    expect(stage.telemetry.instances).toBe(0);
    stage.dispose();
    pool.dispose();
  });

  it('redraws only the cascades due this frame, clearing just their tiles (#727 FR2)', async () => {
    const device = makeMockDevice();
    const atlas = createShadowAtlas(device, 512, 4);
    const telemetry: import('../shadowStage').ShadowTelemetry = emptyTelemetry();
    const stage = await createShadowStage({ device, atlas, scenePools: [], telemetry });
    expect(device.__log.createdPipelines).toContain('shadowCascadeClear');
    const ctx = {
      device,
      encoder: device.createCommandEncoder(),
      swapView: {} as GPUTextureView,
      outputView: {} as GPUTextureView,
      depthView: {} as GPUTextureView,
      width: 1,
      height: 1,
      frame: {} as unknown as import('../frameGraph').FrameUniforms,
      colorCleared: false,
      depthCleared: false,
    };
    stage.payload.cascadeCount = 4;
    for (let i = 0; i < 4; i += 1) stage.payload.cascades[i] = { viewProj: new Float32Array(16), refresh: i !== 3 };
    const before = device.__log.encoderPasses.length;
    stage.encode(ctx);
    const passes = device.__log.encoderPasses.slice(before);
    expect(passes).toEqual(['shadow-cascade:0', 'shadow-cascade:1', 'shadow-cascade:2']);
    expect(telemetry.cascadesDrawn).toBe(3);
    // Only the bank is drawn here: one per redrawn cascade.
    expect(telemetry.draws).toBe(3);
    stage.dispose();
  });

  it('draws only newly added kit meshes into a kept static tile, without clearing it (#1149)', async () => {
    const device = makeMockDevice();
    const atlas = createShadowAtlas(device, 512, 2);
    const telemetry: import('../shadowStage').ShadowTelemetry = emptyTelemetry();
    const calls: { which: string | undefined; only: string[] | null }[] = [];
    const sceneryMeshPass = {
      forEachShadowCasterIn: (
        _vp: Float32Array,
        _cb: unknown,
        which?: string,
        only?: ReadonlySet<string>,
      ) => {
        calls.push({ which, only: only ? [...only] : null });
      },
    } as unknown as import('../../passes/sceneryMesh').SceneryMeshPass;
    const stage = await createShadowStage({ device, atlas, scenePools: [], telemetry, sceneryMeshPass, staticCache: true });
    const ctx = {
      device,
      encoder: device.createCommandEncoder(),
      swapView: {} as GPUTextureView,
      outputView: {} as GPUTextureView,
      depthView: {} as GPUTextureView,
      width: 1,
      height: 1,
      frame: {} as unknown as import('../frameGraph').FrameUniforms,
      colorCleared: false,
      depthCleared: false,
    };
    stage.payload.cascadeCount = 2;
    stage.payload.cascades[0] = { viewProj: new Float32Array(16), staticRedraw: false, staticAdd: new Set(['barn']) };
    stage.payload.cascades[1] = { viewProj: new Float32Array(16), staticRedraw: false, staticAdd: new Set() };
    const before = device.__log.encoderPasses.length;
    stage.encode(ctx);
    const passes = device.__log.encoderPasses.slice(before);
    expect(passes).toEqual(['shadow-static-add:0', 'shadow-cascade:0', 'shadow-cascade:1']);
    expect(telemetry.staticCascadesDrawn ?? 0).toBe(0);
    // The add pass asks for the named static meshes only; each cascade then
    // draws its movers on top of the blit.
    expect(calls).toEqual([
      { which: 'static', only: ['barn'] },
      { which: 'dynamic', only: null },
      { which: 'dynamic', only: null },
    ]);
    stage.dispose();
  });

  it('cuts leaf cards out of the shadow map, and writes plain depth for the rest (foliage-cards)', async () => {
    const device = makeMockDevice();
    const atlas = createShadowAtlas(device, 512, 1);
    const telemetry: import('../shadowStage').ShadowTelemetry = emptyTelemetry();
    const buffer = (label: string) => ({ label }) as unknown as GPUBuffer;
    const snapshot = (id: string, cutout: boolean) => ({
      id,
      positionBuffer: buffer(`${id}-pos`),
      indexBuffer: buffer(`${id}-idx`),
      indexFormat: 'uint16' as const,
      indexCount: 3,
      instanceBuffer: buffer(`${id}-inst`),
      instanceOffset: 0,
      instanceSize: 112,
      instanceCount: 1,
      castsShadow: true,
      uvBuffer: buffer(`${id}-uv`),
      cutoutTexture: cutout ? ({ createView: () => ({}) } as unknown as GPUTexture) : null,
    });
    const sceneryMeshPass = {
      forEachShadowCasterIn: (_vp: Float32Array, cb: (m: unknown, runs: Uint32Array, n: number) => void) => {
        cb(snapshot('barn', false), new Uint32Array([0, 1]), 1);
        cb(snapshot('oak', true), new Uint32Array([0, 1]), 1);
        cb(snapshot('shed', false), new Uint32Array([0, 1]), 1);
      },
    } as unknown as import('../../passes/sceneryMesh').SceneryMeshPass;
    const stage = await createShadowStage({ device, atlas, scenePools: [], telemetry, sceneryMeshPass });
    const log: string[] = [];
    const encoder = device.createCommandEncoder();
    const begin = encoder.beginRenderPass.bind(encoder);
    encoder.beginRenderPass = (desc: GPURenderPassDescriptor) => {
      const pass = begin(desc);
      pass.setPipeline = (p: GPURenderPipeline) => void log.push(`pipeline ${p.label}`);
      pass.setVertexBuffer = (slot: number, b: GPUBuffer | null) => void log.push(`vb${slot} ${b?.label ?? ''}`);
      pass.drawIndexed = () => void log.push('draw');
      return pass;
    };
    const ctx = {
      device,
      encoder,
      swapView: {} as GPUTextureView,
      outputView: {} as GPUTextureView,
      depthView: {} as GPUTextureView,
      width: 1,
      height: 1,
      frame: {} as unknown as import('../frameGraph').FrameUniforms,
      colorCleared: false,
      depthCleared: false,
    };
    stage.payload.cascadeCount = 1;
    stage.payload.cascades[0] = { viewProj: new Float32Array(16), refresh: true };
    stage.encode(ctx);
    const kit = log.slice(log.findIndex((l) => l === 'pipeline sceneryMeshDepth'));
    expect(kit).toEqual([
      'pipeline sceneryMeshDepth',
      'vb0 barn-pos',
      'draw',
      'pipeline sceneryMeshDepth-cutout',
      'vb0 oak-pos',
      'vb1 oak-uv',
      'draw',
      'pipeline sceneryMeshDepth',
      'vb0 shed-pos',
      'draw',
    ]);
    stage.dispose();
  });
});
