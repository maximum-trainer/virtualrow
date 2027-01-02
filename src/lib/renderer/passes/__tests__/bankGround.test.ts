import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createBankPass, GROUND_BIOME_OFFSET, meanLinearGrass } from '../bank';
import { BANK_BIOME_SLOTS, BANK_BIOME_WEIGHTS } from '../../plan/bankBiome';
import { HORIZON_BLEND, HORIZON_HAZE_WGSL } from '../../engine/shaderSnippets';
import { GROUND_HAZE_END_M, GROUND_HAZE_START_M } from '../../plan/groundPlane';

const passesDir = dirname(fileURLToPath(import.meta.url)) + '/..';
const read = (f: string) => readFileSync(join(passesDir, f), 'utf8');

beforeAll(() => {
  const g = globalThis as unknown as Record<string, Record<string, number>>;
  g['GPUBufferUsage'] = { VERTEX: 32, INDEX: 16, UNIFORM: 64, COPY_DST: 8 };
  g['GPUTextureUsage'] = { TEXTURE_BINDING: 4, COPY_DST: 2 };
});

interface PipelineDesc {
  label: string;
  vertex: { entryPoint: string };
  depthStencil: { depthWriteEnabled: boolean; depthCompare: string };
}

const makeDevice = () => {
  const pipelines: PipelineDesc[] = [];
  const modules: string[] = [];
  const device = {
    createShaderModule: vi.fn((d: { code: string }) => { modules.push(d.code); return {}; }),
    createRenderPipeline: vi.fn((d: PipelineDesc) => {
      pipelines.push(d);
      return { label: d.label, getBindGroupLayout: vi.fn(() => ({})) };
    }),
    createBuffer: vi.fn((d: { size: number }) => ({ size: d.size, destroy: vi.fn() })),
    createTexture: vi.fn(() => ({ createView: vi.fn(() => ({})), destroy: vi.fn() })),
    createSampler: vi.fn(() => ({})),
    createBindGroup: vi.fn(() => ({})),
    queue: { writeBuffer: vi.fn(), writeTexture: vi.fn() },
  };
  return { device: device as unknown as GPUDevice, pipelines, modules };
};

const makeCtx = () => {
  const calls: string[] = [];
  const pass = {
    setPipeline: vi.fn((p: { label: string }) => calls.push(`pipeline:${p.label}`)),
    setBindGroup: vi.fn(),
    setVertexBuffer: vi.fn(),
    setIndexBuffer: vi.fn(),
    setViewport: vi.fn((...v: number[]) => calls.push(`viewport:${v.join(',')}`)),
    drawIndexed: vi.fn((n: number) => calls.push(`draw:${n}`)),
    end: vi.fn(),
  };
  const ctx = {
    encoder: { beginRenderPass: vi.fn(() => pass) },
    swapView: {},
    depthView: {},
    width: 640,
    height: 360,
  };
  return { ctx: ctx as never, calls };
};

const opts = (device: GPUDevice) => ({
  device,
  format: 'bgra8unorm' as GPUTextureFormat,
  frameUniforms: {} as GPUBuffer,
  lightingUniforms: {} as GPUBuffer,
  shadow: { uniforms: {} as GPUBuffer, atlasView: {} as GPUTextureView, cmpSampler: {} as GPUSampler },
});

describe('bank pass draws the land out to the horizon (#725, #755)', () => {
  it('creates a ground pipeline that never writes or tests depth', async () => {
    const { device, pipelines } = makeDevice();
    await createBankPass(opts(device));
    const ground = pipelines.find((p) => p.label === 'bank-ground');
    expect(ground).toBeTruthy();
    expect(ground!.vertex.entryPoint).toBe('vs_ground');
    // No depth write and no depth test: the plane can never z-fight the
    // water or hide anything, whatever the distance.
    expect(ground!.depthStencil.depthWriteEnabled).toBe(false);
    expect(ground!.depthStencil.depthCompare).toBe('always');
  });

  it('draws the ground before the bank strips', async () => {
    const { device } = makeDevice();
    const pass = await createBankPass(opts(device));
    const { ctx, calls } = makeCtx();
    pass.encode(ctx);
    const ground = calls.indexOf('pipeline:bank-ground');
    const bank = calls.indexOf('pipeline:bank');
    expect(ground).toBeGreaterThanOrEqual(0);
    expect(bank).toBeGreaterThan(ground);
    expect(calls.filter((c) => c.startsWith('draw:')).length).toBe(2);
  });

  it('groundLast: the ground draws from its own pass, only where the depth is still clear', async () => {
    const { device, pipelines } = makeDevice();
    const pass = await createBankPass({ ...opts(device), groundLast: true });
    const ground = pipelines.find((p) => p.label === 'bank-ground')!;
    expect(ground.depthStencil).toMatchObject({ depthWriteEnabled: false, depthCompare: 'less-equal' });
    const strips = makeCtx();
    pass.encode(strips.ctx);
    expect(strips.calls).not.toContain('pipeline:bank-ground');
    const after = makeCtx();
    pass.groundPass!.encode(after.ctx);
    // The [1, 1] depth range is what stops it fighting the water 0.1 m below.
    expect(after.calls).toEqual(['viewport:0,0,640,360,1,1', 'pipeline:bank-ground', 'draw:6']);
    pass.dispose();
    const gone = makeCtx();
    pass.groundPass!.encode(gone.ctx);
    expect(gone.calls).toEqual([]);
  });

  it('has no separate ground pass by default', async () => {
    const { device } = makeDevice();
    expect((await createBankPass(opts(device))).groundPass).toBeNull();
  });

  it('fades by alpha, so ground, bank and water all blend into the sky behind', async () => {
    const { device, pipelines, modules } = makeDevice();
    await createBankPass(opts(device));
    expect(modules[0]).toContain('fn horizonAlpha(');
    expect(modules[0]).toContain('fn vs_ground(');
    for (const p of pipelines) {
      expect((p as unknown as { fragment: { targets: { blend?: unknown }[] } }).fragment.targets[0]!.blend)
        .toEqual(HORIZON_BLEND);
    }
    expect(read('water.wgsl')).toContain('horizonAlpha(');
    // #1599 — both water passes draw with the shared program.
    expect(read('waterProgram.ts')).toContain('blend: HORIZON_BLEND');
  });

  it('gives the far ground the mean grass colour in linear space', () => {
    const px = new Uint8Array(128 * 128 * 4).fill(255);
    // Left (grass) half mid-grey sRGB 188 = linear 0.5; right half stays white.
    for (let y = 0; y < 128; y++) for (let x = 0; x < 64; x++) {
      const i = (y * 128 + x) * 4; px[i] = 188; px[i + 1] = 188; px[i + 2] = 188;
    }
    const m = meanLinearGrass(px);
    expect(m[0]).toBeCloseTo(0.5, 1);
    expect(m[1]).toBeCloseTo(0.5, 1);
    expect(m[2]).toBeCloseTo(0.5, 1);
  });
});

describe('ground cover by biome (#725 FR5)', () => {
  it('feeds the strips their biome weights and the shader the biome tints', async () => {
    const { device, pipelines, modules } = makeDevice();
    const pass = await createBankPass(opts(device));
    expect(modules[0]).toContain('const BIOME_TINT_MARSH:');
    const bank = pipelines.find((p) => p.label === 'bank') as unknown as {
      vertex: { buffers: { arrayStride: number; attributes: { shaderLocation: number; format: string }[] }[] };
    };
    expect(bank.vertex.buffers[2]!.arrayStride).toBe(BANK_BIOME_WEIGHTS * 4);
    expect(bank.vertex.buffers[2]!.attributes.map((a) => a.format)).toEqual(['float32x4', 'float32']);
    const { ctx } = makeCtx();
    pass.encode(ctx);
    for (const name of ['marsh', 'scrub', 'green', 'woodland', 'meadow', 'fields']) {
      expect(read('bank.wgsl')).toContain(`fn ${name}Ground(`);
    }
  });

  it('turns the ground plane over to the band the boat is in, writing only on a change', async () => {
    const { device } = makeDevice();
    const pass = await createBankPass({
      ...opts(device),
      profileForProgress: (t: number) => (t < 0.5 ? 'farmland' : 'wetland'),
    });
    const write = device.queue.writeBuffer as unknown as ReturnType<typeof vi.fn>;
    const groundWrites = () => write.mock.calls.filter((c) => c[1] === GROUND_BIOME_OFFSET);
    const last = () => groundWrites().at(-1)![2] as Float32Array;
    expect(last()[BANK_BIOME_SLOTS.indexOf('fields')]).toBeCloseTo(1);
    const before = groundWrites().length;
    pass.setBoatProgress(0.1);
    expect(groundWrites().length).toBe(before);
    pass.setBoatProgress(0.9);
    expect(last()[BANK_BIOME_SLOTS.indexOf('marsh')]).toBeCloseTo(1);
    expect(last()[BANK_BIOME_SLOTS.indexOf('fields')]).toBe(0);
  });
});

describe('the ground plane at the land relief (#745 FR1)', () => {
  it('lifts the ground to the relief at the boat and lights the bank from its own slope', async () => {
    const { device } = makeDevice();
    const pass = await createBankPass({ ...opts(device), reliefForProgress: (t: number) => 4 * t });
    const write = device.queue.writeBuffer as unknown as ReturnType<typeof vi.fn>;
    const last = () => write.mock.calls.filter((c) => c[1] === GROUND_BIOME_OFFSET).at(-1)![2] as Float32Array;
    expect(last()[BANK_BIOME_WEIGHTS]).toBe(0);
    pass.setBoatProgress(0.5);
    expect(last()[BANK_BIOME_WEIGHTS]).toBeCloseTo(2);
    const src = read('bank.wgsl');
    expect(src).toContain('position.y + grass.groundLift');
    expect(src).toMatch(/cross\(dpdy\(in\.worldPos\), dpdx\(in\.worldPos\)\)/);
  });
});

describe('the shore of a drawn lake (#745 FR2)', () => {
  it('draws a shore band round each lake after the strips, and none without lakes', async () => {
    const lake = { outer: [{ x: -200, z: -200 }, { x: 200, z: -200 }, { x: 200, z: 200 }, { x: -200, z: 200 }], holes: [] };
    const { device } = makeDevice();
    const pass = await createBankPass({ ...opts(device), lakes: [lake], lakeShoreOnWater: () => false });
    const { ctx, calls } = makeCtx();
    pass.encode(ctx);
    expect(calls.filter((c) => c.startsWith('draw:')).length).toBe(3);
    const plain = makeDevice();
    const none = await createBankPass({ ...opts(plain.device), lakes: [] });
    const quiet = makeCtx();
    none.encode(quiet.ctx);
    expect(quiet.calls.filter((c) => c.startsWith('draw:')).length).toBe(2);
  });
});

describe('horizon haze range', () => {
  it('is generated from the plan constants, not typed twice', () => {
    expect(HORIZON_HAZE_WGSL).toContain(`const HAZE_START_M: f32 = ${GROUND_HAZE_START_M.toFixed(1)};`);
    expect(HORIZON_HAZE_WGSL).toContain(`const HAZE_END_M: f32 = ${GROUND_HAZE_END_M.toFixed(1)};`);
    expect(read('bank.wgsl')).not.toContain('const HAZE_START_M');
  });

  it('the biome ground begins inside the bank strip and is complete at its outer edge', () => {
    const src = read('bank.wgsl');
    expect(src).toContain('const GROUND_SHORE_DIST_M: f32 = 60.0;');
    expect(src).toMatch(/smoothstep\(\s*BIOME_BLEND_START_M\s*,\s*GROUND_SHORE_DIST_M/);
  });
});

describe('the ground from the map land cover (#764 FR1-FR3, FR9)', () => {
  it('uploads the class mask as r8uint, binds it, and switches the shader to it', async () => {
    const { buildLandCoverMask } = await import('../../../scenery/landCoverMask');
    const { LAND_COVER_MASK_OFFSET } = await import('../bank');
    const mask = buildLandCoverMask({
      bounds: { minX: -100, minZ: -50, maxX: 100, maxZ: 50 },
      features: [{ kind: 'wood', shape: 'polygon', points: [[0, 0], [40, 0], [40, 40], [0, 0]] }],
    });
    const { device } = makeDevice();
    const textures = (device.createTexture as unknown as ReturnType<typeof vi.fn>);
    await createBankPass({ ...opts(device), landCover: mask });
    const landCover = textures.mock.calls.map((c) => c[0]).find((d: { label: string }) => d.label === 'bank-land-cover');
    expect(landCover).toMatchObject({ format: 'r8uint', size: { width: mask.width, height: mask.height } });
    const writes = (device.queue.writeTexture as unknown as ReturnType<typeof vi.fn>).mock.calls;
    expect(writes.some((c) => c[1] === mask.data)).toBe(true);
    const uniform = (device.queue.writeBuffer as unknown as ReturnType<typeof vi.fn>).mock.calls.find(
      (c) => c[1] === LAND_COVER_MASK_OFFSET,
    )!;
    expect(Array.from(uniform[2] as Float32Array)).toEqual([-100, -50, 8, 1, mask.width, mask.height, 0, 0]);
    const groups = (device.createBindGroup as unknown as ReturnType<typeof vi.fn>).mock.calls
      .map((c) => c[0] as { label: string; entries: { binding: number }[] })
      .filter((g) => g.entries.some((e) => e.binding === 5));
    expect(groups).toHaveLength(2);
  });

  it('binds a 1x1 unknown stand-in with the mask off when there is no land cover (FR9)', async () => {
    const { packLandCoverUniform } = await import('../bank');
    const { device } = makeDevice();
    await createBankPass(opts(device));
    const landCover = (device.createTexture as unknown as ReturnType<typeof vi.fn>).mock.calls
      .map((c) => c[0])
      .find((d: { label: string }) => d.label === 'bank-land-cover');
    expect(landCover.size).toEqual({ width: 1, height: 1 });
    expect(packLandCoverUniform(null)[3]).toBe(0);
  });

  it('decides the ground by class where it is known and drops invented hedges near real ones', () => {
    const wgsl = read('bank.wgsl');
    expect(wgsl).toContain('var landCover: texture_2d<u32>;');
    expect(wgsl).toContain('fn landCoverAt(');
    // The hash-field patchwork only through the fields weight, and its
    // hedge grid scaled by the near-real-hedge bit.
    expect(wgsl).toMatch(/fieldsGround\(worldXZ, dist, inventedHedges\) \* biome\.x/);
    expect(wgsl).toContain('select(1.0, 0.0, (raw & 128u) != 0u)');
    expect(wgsl).toContain('builtGround(worldXZ, dist) * built');
  });

  it('draws no ground seaward of the coastline, and shades the shore beside it as marsh (FR6)', () => {
    const wgsl = read('bank.wgsl');
    expect(wgsl).toContain('let raw = maskTexel(here);');
    expect(wgsl).toMatch(/if \(!TERRAIN && \(raw & 15u\) == 11u\) \{\s*if \(!SHORE_WET \|\| [^{]*\{ discard; \}/);
    expect(wgsl).toContain('case 5u, 9u, 11u: { w.a.w = 1.0; }');
  });

  it('leaves no hole in low land where no water is drawn (#1663): a bed fades with the water over it, and is not cut away', () => {
    const wgsl = read('bank.wgsl');
    expect(wgsl.match(/discard;/g)).toHaveLength(1);
    expect(wgsl).toContain('select(landAlpha(camDist, frame.fog.z), horizonAlpha(camDist), bed)');
  });
});

describe('bank detail (bank-detail)', () => {
  const bank = read('bank.wgsl');

  it('compiles the flag into the shader as a constant, off when omitted', async () => {
    const { bankFeatureWgsl } = await import('../bank');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(bankFeatureWgsl(undefined)).toMatch(/^const BANK_DETAIL: bool = false;\nconst BANK_FRINGE: bool = false;\nconst GROUND_PHOTO: bool = false;\n/);
    expect(bankFeatureWgsl(applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'bank-detail').flags)).toMatch(/^const BANK_DETAIL: bool = true;\nconst BANK_FRINGE: bool = false;\n/);
    expect(bankFeatureWgsl(applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'bank-fringe').flags)).toMatch(/^const BANK_DETAIL: bool = false;\nconst BANK_FRINGE: bool = true;\n/);
    expect(read('bank.ts')).toContain('const code = bankFeatureWgsl(graphics) + SHADOW_UNIFORMS_WGSL');
  });

  it('varies the grass after the season tint and before the light: dry patches, clumps, less saturation', () => {
    const detail = bank.indexOf('if (BANK_DETAIL) {');
    expect(detail).toBeGreaterThan(bank.indexOf('col = seasonalGround(col, u32(grass.season + 0.5));'));
    expect(detail).toBeLessThan(bank.indexOf('let shaded = col * shade;'));
    // `ground-climate` widens the share by the route's dryness; off, the fixed share.
    expect(bank).toContain('col = mix(col, col * BANK_DRY_TINT, dry * select(BANK_DRY_SHARE, mix(BANK_DRY_SHARE, 0.9, grass.dryness), GROUND_CLIMATE));');
    expect(bank).toContain('col = mix(vec3<f32>(dot(col, vec3<f32>(0.2126, 0.7152, 0.0722))), col, BANK_SATURATION);');
    // The clumps fade with the texture past the middle distance, so far
    // ground does not shimmer.
    expect(bank).toMatch(/clumps = mix\(1\.0, .*, 1\.0 - farTex\);/);
  });
});

describe('bank fringe (bank-fringe)', () => {
  const bank = read('bank.wgsl');

  it('paints the long grass after the season tint and before the bank detail, only on grassy shore outside towns', () => {
    const fringe = bank.indexOf('if (BANK_FRINGE && !TERRAIN) {');
    expect(fringe).toBeGreaterThan(bank.indexOf('col = seasonalGround(col, u32(grass.season + 0.5));'));
    expect(fringe).toBeLessThan(bank.indexOf('if (BANK_DETAIL) {'));
    expect(bank).toContain('let fringeW = bankFringe(in.worldXZ, shoreDist, farTex) * (1.0 - shoreSum) * (1.0 - built);');
  });

  it('is a band above the waterline with a ragged top and mown gaps, its stalk grain gone with the texture', () => {
    const fn = bank.slice(bank.indexOf('fn bankFringe'), bank.indexOf('}', bank.indexOf('return band')));
    expect(fn).toContain('smoothstep(FRINGE_FOOT_M, FRINGE_FOOT_M + 0.25, d)');
    expect(fn).toMatch(/let top = FRINGE_TOP_M \* \(.*valueNoise/);
    expect(fn).toContain('let mown = smoothstep(FRINGE_MOWN_FROM, FRINGE_MOWN_FROM + 0.06, valueNoise(');
    expect(fn).toContain('* (1.0 - farTex)');
  });
});

describe('vs_ground hides the land seen from below', () => {
  it('moves every corner off screen when the eye is not above the land, by the CPU rule', async () => {
    const { GROUND_EYE_CLEARANCE_M } = await import('../../plan/groundPlane');
    const wgsl = read('bank.wgsl');
    const vs = wgsl.slice(wgsl.indexOf('fn vs_ground'), wgsl.indexOf('fn hash12'));
    expect(vs).toContain(`let seen = frame.camPos.y > world.y + ${GROUND_EYE_CLEARANCE_M};`);
    expect(vs).toContain('out.pos = select(vec4<f32>(2.0, 2.0, 2.0, 1.0), frame.viewProj * vec4<f32>(world, 1.0), seen);');
  });
});

// `ground-late` — the land plane was shaded under the whole river, then the
// water drew over it: 0.21 of 2.47 ms on the phone chase (reports/gfx/pt1).
// The flag now turns on dev's late ground (`groundLast`, #1649) at every
// tier; `rideScene` passes `leanPasses || ground-late`.
describe('ground-late', () => {
  it('leaves the ground out of the bank pass and draws it in its own pass', async () => {
    const { device } = makeDevice();
    const pass = await createBankPass({ ...opts(device), groundLast: true });
    const { ctx, calls } = makeCtx();
    pass.encode(ctx);
    expect(calls).not.toContain('pipeline:bank-ground');
    expect(calls).toContain('pipeline:bank');
    expect(pass.groundPass).not.toBeNull();
  });

  it('is no longer a vertex entry point of its own', () => {
    expect(read('bank.wgsl')).not.toContain('vs_ground_late');
  });

  // Removing vs_ground_late once left its `@vertex` on hash12, which the
  // browser rejected ("missing entry point IO attribute"): no ride started.
  it('puts every stage attribute on an entry point', () => {
    const stages = [...read('bank.wgsl').matchAll(/@(vertex|fragment)\s+fn\s+(\w+)/g)].map((m) => m[2]);
    const attrs = read('bank.wgsl').match(/@(vertex|fragment)\b/g) ?? [];
    expect(stages.length).toBe(attrs.length);
    for (const name of stages) expect(name).toMatch(/^(vs|fs)_/);
  });
});


// `ground-photo` — a photographic grain map (Poly Haven CC0, built by
// scripts/build_ground_detail.py) multiplies the bank ground's colour.
describe('ground photo (ground-photo)', () => {
  const bank = read('bank.wgsl');

  it('compiles the flag and the detail constants into the shader from groundDetail.ts', async () => {
    const { bankFeatureWgsl } = await import('../bank');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    const { GROUND_DETAIL_TILE_M, GROUND_DETAIL_TURN, GROUND_DETAIL_GAIN } = await import('../../../scenery/groundDetail');
    const on = bankFeatureWgsl(applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'ground-photo').flags);
    expect(on).toContain('const GROUND_PHOTO: bool = true;');
    expect(on).toContain(`const GROUND_TILE_FINE_M: f32 = ${GROUND_DETAIL_TILE_M[0]};`);
    expect(on).toContain(`const GROUND_TILE_COARSE_M: f32 = ${GROUND_DETAIL_TILE_M[1]};`);
    expect(on).toContain(`const GROUND_TURN: f32 = ${GROUND_DETAIL_TURN};`);
    expect(on).toContain(`const GROUND_GAIN: f32 = ${GROUND_DETAIL_GAIN};`);
  });

  it('grains the ground after the detail and before the light, earth at the water and grass beyond', () => {
    expect(bank).toMatch(/@group\(2\) @binding\(6\) var groundDetail: texture_2d<f32>;/);
    expect(bank).toMatch(/@group\(2\) @binding\(7\) var groundDetailSampler: sampler;/);
    const at = bank.indexOf('if (GROUND_PHOTO) {');
    expect(at).toBeGreaterThan(bank.indexOf('if (BANK_DETAIL) {'));
    expect(at).toBeLessThan(bank.indexOf('let shaded = col * shade;'));
    expect(bank).toContain('col = col * groundGrain(mix(fine.y, fine.x, shoreMix), mix(coarse.y, coarse.x, shoreMix));');
  });

  const texture = () => ({ createView: vi.fn(() => ({ tag: 'detail' })), destroy: vi.fn() }) as unknown as GPUTexture;

  it('binds a stand-in at 6 to 8 and loads nothing with the flag off', async () => {
    const { device } = makeDevice();
    const load = vi.fn(() => Promise.resolve(texture()));
    await createBankPass({ ...opts(device), loadGroundDetail: load });
    expect(load).not.toHaveBeenCalled();
    const calls = (device.createBindGroup as unknown as { mock: { calls: [{ entries: { binding: number }[] }][] } }).mock.calls;
    const grass = calls.filter(([d]) => d.entries.some((e) => e.binding === 5));
    expect(grass.length).toBe(2);
    for (const [d] of grass) expect(d.entries.map((e) => e.binding)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('loads the map with the flag on and rebinds both ground bind groups to it', async () => {
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    const { device } = makeDevice();
    const tex = texture();
    const load = vi.fn(() => Promise.resolve(tex));
    await createBankPass({ ...opts(device), graphics: applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'ground-photo').flags, loadGroundDetail: load });
    expect(load).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    await Promise.resolve();
    const calls = (device.createBindGroup as unknown as { mock: { calls: [{ entries: { binding: number; resource: unknown }[] }][] } }).mock.calls;
    const rebound = calls.filter(([d]) => d.entries.some((e) => e.binding === 6 && (e.resource as { tag?: string }).tag === 'detail'));
    expect(rebound.length).toBe(2);
  });
});

// `ground-climate` — the grass dries toward straw in a dry climate (the
// Mediterranean summer, California, Australia, the South African veld)
// where every route used to carry the same lush lawn.
describe('ground-climate', () => {
  it('writes the route\'s dryness into the grass uniform\'s spare slot, 0 without one', async () => {
    const grassWrite = (device: ReturnType<typeof makeDevice>['device']) =>
      (device.queue.writeBuffer as unknown as ReturnType<typeof vi.fn>).mock.calls
        .map((c) => c[2])
        .find((d): d is Float32Array => d instanceof Float32Array && d.length === 8 && d[2] === 1)!;
    const dry = makeDevice();
    await createBankPass({ ...opts(dry.device), dryness: 0.6 });
    expect(grassWrite(dry.device)[3]).toBeCloseTo(0.6, 5);
    const lush = makeDevice();
    await createBankPass(opts(lush.device));
    expect(grassWrite(lush.device)[3]).toBe(0);
  });

  it('is a feature constant, off by default, and dries the grass after the season tint', async () => {
    const { bankFeatureWgsl } = await import('../bank');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(bankFeatureWgsl(undefined)).toContain('const GROUND_CLIMATE: bool = false;\n');
    expect(bankFeatureWgsl(applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'ground-climate').flags)).toContain('const GROUND_CLIMATE: bool = true;\n');
    const bank = read('bank.wgsl');
    const at = bank.indexOf('if (GROUND_CLIMATE) {');
    expect(at).toBeGreaterThan(bank.indexOf('col = seasonalGround(col, u32(grass.season + 0.5));'));
    expect(bank).toContain('  dryness: f32,\n');
    // The long fringe paints over the ground from the grass mean, so it dries too.
    expect(bank).toContain('      long = climateDry(long, grass.dryness);');
  });
});

describe('meadow flowers (meadow-flowers)', () => {
  it('blooms only under the flag, in spring and summer, and fades from heads to a tint by pixel size', async () => {
    const bank = read('bank.wgsl');
    const { bankFeatureWgsl } = await import('../bank');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(bankFeatureWgsl(undefined)).toContain('const MEADOW_FLOWERS: bool = false;');
    expect(bankFeatureWgsl(applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'meadow-flowers').flags)).toContain('const MEADOW_FLOWERS: bool = true;');
    expect(bank).toContain('if (MEADOW_FLOWERS && grass.season < 1.5) {');
    expect(bank).toMatch(/let cover = mix\(mix\(head, cluster, smoothstep\([^)]*px\)\), 0\.18, smoothstep\([^)]*px\)\);/);
  });
});
