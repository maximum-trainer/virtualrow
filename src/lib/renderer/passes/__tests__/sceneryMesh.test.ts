/// <reference types="@webgpu/types" />
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  cardsDepthPrepass,
  createSceneryMeshPass,
  isKitWindowColour,
  SCENERY_INSTANCE_BYTES,
  SCENERY_LOD1_METRES,
  type SceneryMeshInput,
} from '../sceneryMesh';
import sceneryMeshDepthWgsl from '../sceneryMeshDepth.wgsl?raw';
import sceneryMeshWgsl from '../sceneryMesh.wgsl?raw';
import { mat4, mat4Identity } from '../../math/mat4';
import { WgslReflect } from 'wgsl_reflect/wgsl_reflect.module.js';
import { ALWAYS_REVEALED, SCENERY_REVEAL_SECONDS, SCENERY_VISIBILITY_METRES } from '../sceneryReveal';

// jsdom doesn't ship the WebGPU globals; the pass reads a few usage and
// stage flags, so numeric stubs are enough for coverage.
beforeAll(() => {
  (globalThis as unknown as { GPUBufferUsage: Record<string, number> }).GPUBufferUsage = {
    VERTEX: 32, INDEX: 16, STORAGE: 128, UNIFORM: 64, COPY_DST: 8,
  };
  (globalThis as unknown as { GPUTextureUsage: Record<string, number> }).GPUTextureUsage ??= {
    COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16,
  };
  // The pipelines read GPUShaderStage too: stub it here, so no test leans on
  // another having loaded _mockWebGPU first (a shuffled run failed on that).
  (globalThis as unknown as { GPUShaderStage: Record<string, number> }).GPUShaderStage ??= {
    VERTEX: 1, FRAGMENT: 2, COMPUTE: 4,
  };
});

/**
 * The pass is thin WebGPU wiring — no Node WebGPU implementation to run it
 * against — so these tests stub the device and check that the pass walks the
 * registry correctly: skips when no meshes are registered, skips when every
 * mesh has 0 instances, draws N instances when they're set, clamps to
 * `maxInstances`, and ignores a double `register` of the same id.
 */

const makeBuffer = () => ({
  destroy: vi.fn(),
  mapAsync: vi.fn(),
  getMappedRange: vi.fn(),
  unmap: vi.fn(),
}) as unknown as GPUBuffer;

const makePass = () => {
  const setBindGroup = vi.fn();
  const setPipeline = vi.fn();
  const setVertexBuffer = vi.fn();
  const setIndexBuffer = vi.fn();
  const drawIndexed = vi.fn();
  const end = vi.fn();
  const pass = { setBindGroup, setPipeline, setVertexBuffer, setIndexBuffer, drawIndexed, end } as unknown as GPURenderPassEncoder;
  return { pass, setBindGroup, setPipeline, setVertexBuffer, drawIndexed, setIndexBuffer, end };
};

const makeDevice = () => {
  const queue = { writeBuffer: vi.fn() } as unknown as GPUQueue;
  const bindGroups: unknown[] = [];
  const device = {
    createShaderModule: vi.fn(() => ({})),
    createRenderPipeline: vi.fn(() => ({
      getBindGroupLayout: vi.fn(() => ({})),
    })),
    createPipelineLayout: vi.fn((desc: GPUPipelineLayoutDescriptor) => ({ desc })),
    createBindGroupLayout: vi.fn((desc: GPUBindGroupLayoutDescriptor) => ({ desc })),
    createBuffer: vi.fn((_desc?: GPUBufferDescriptor) => makeBuffer()),
    createTexture: vi.fn(() => ({ createView: vi.fn(() => ({})), destroy: vi.fn() })),
    createSampler: vi.fn(() => ({})),
    createBindGroup: vi.fn((desc: GPUBindGroupDescriptor) => {
      bindGroups.push(desc);
      return {} as GPUBindGroup;
    }),
    queue,
  } as unknown as GPUDevice;
  return { device, queue, bindGroups };
};

const makeInput = (over: Partial<SceneryMeshInput> = {}): SceneryMeshInput => ({
  id: over.id ?? 'test-mesh',
  positions: over.positions ?? new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
  normals: over.normals ?? new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]),
  indices: over.indices ?? new Uint16Array([0, 1, 2]),
  baseColor: over.baseColor ?? [0.3, 0.5, 0.4, 1],
  ...(over.colors ? { colors: over.colors } : {}),
  ...(over.uvs ? { uvs: over.uvs } : {}),
  maxInstances: over.maxInstances ?? 4,
  ...(over.revealAt !== undefined ? { revealAt: over.revealAt } : {}),
});

describe('createSceneryMeshPass', () => {
  it('starts with no registered meshes', async () => {
    const { device } = makeDevice();
    const frameBuf = makeBuffer();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: frameBuf });
    expect(p.meshCount).toBe(0);
  });

  it('registers a mesh and ignores a second register with the same id', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register(makeInput({ id: 'buoy' }));
    expect(p.meshCount).toBe(1);
    p.register(makeInput({ id: 'buoy' }));
    expect(p.meshCount).toBe(1);
    p.register(makeInput({ id: 'post' }));
    expect(p.meshCount).toBe(2);
  });

  it('setInstances is a no-op for unknown ids', async () => {
    const { device, queue } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    const writeCountBefore = (queue.writeBuffer as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
    p.setInstances('does-not-exist', [mat4Identity(mat4())]);
    const writeCountAfter = (queue.writeBuffer as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
    expect(writeCountAfter).toBe(writeCountBefore);
  });

  it('clamps setInstances to the registered maxInstances', async () => {
    const { device, queue } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register(makeInput({ id: 'buoy', maxInstances: 2 }));
    const writesBefore = (queue.writeBuffer as unknown as { mock: { calls: unknown[][] } }).mock.calls.length;
    p.setInstances('buoy', [mat4Identity(mat4()), mat4Identity(mat4()), mat4Identity(mat4()), mat4Identity(mat4())]);
    const writesAfter = (queue.writeBuffer as unknown as { mock: { calls: unknown[][] } }).mock.calls.length;
    // Clamped to 2 instances, in one write.
    expect(writesAfter - writesBefore).toBe(1);
    const last = (queue.writeBuffer as unknown as { mock: { calls: unknown[][] } }).mock.calls.at(-1)!;
    expect((last[2] as Float32Array).byteLength).toBe(2 * SCENERY_INSTANCE_BYTES);
  });

  // #726 VP-08 FR4 — one model's instances go up in one write, not one per instance.
  it('uploads 400 instances in exactly one writeBuffer', async () => {
    const { device, queue } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register(makeInput({ id: 'tree', maxInstances: 1024 }));
    const calls = (queue.writeBuffer as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    const before = calls.length;
    const instances = Array.from({ length: 400 }, (_, i) => {
      const m = mat4Identity(mat4());
      m[12] = i;
      return m;
    });
    p.setInstances('tree', instances);
    expect(calls.length - before).toBe(1);
    const [, offset, data] = calls[calls.length - 1] as [GPUBuffer, number, Float32Array];
    expect(offset).toBe(0);
    expect(data.byteLength).toBe(400 * SCENERY_INSTANCE_BYTES);
    expect(data[399 * (SCENERY_INSTANCE_BYTES / 4) + 12]).toBe(399);
  });

  it('encode skips when nothing is registered', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    const encoderBeginRenderPass = vi.fn();
    p.encode({ encoder: { beginRenderPass: encoderBeginRenderPass } } as unknown as Parameters<typeof p.encode>[0]);
    expect(encoderBeginRenderPass).not.toHaveBeenCalled();
  });

  it('encode skips when every registered mesh has 0 instances', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register(makeInput({ id: 'buoy' }));
    const beginRenderPass = vi.fn();
    p.encode({ encoder: { beginRenderPass } } as unknown as Parameters<typeof p.encode>[0]);
    expect(beginRenderPass).not.toHaveBeenCalled();
  });

  it('encode draws per-mesh when instances are set', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register(makeInput({ id: 'buoy', maxInstances: 4 }));
    p.register(makeInput({ id: 'post', maxInstances: 4, indices: new Uint32Array([0, 1, 2]) }));
    p.setInstances('buoy', [mat4Identity(mat4()), mat4Identity(mat4())]);
    p.setInstances('post', [mat4Identity(mat4())]);
    const { pass, drawIndexed, end } = makePass();
    const beginRenderPass = vi.fn(() => pass);
    p.encode({
      encoder: { beginRenderPass },
      swapView: {},
      depthView: {},
    } as unknown as Parameters<typeof p.encode>[0]);
    expect(beginRenderPass).toHaveBeenCalledTimes(1);
    // One drawIndexed per registered-with-instances mesh.
    expect(drawIndexed).toHaveBeenCalledTimes(2);
    // 3 indices per mesh, 2 instances for buoy, 1 for post.
    expect(drawIndexed.mock.calls[0]![1]).toBe(2);
    expect(drawIndexed.mock.calls[1]![1]).toBe(1);
    expect(end).toHaveBeenCalled();
  });

  it('publishes this frame\'s draws, instances and triangles, reset every frame (#737 FR2)', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register(makeInput({ id: 'buoy', maxInstances: 4, indices: new Uint16Array([0, 1, 2, 0, 2, 1]) }));
    p.register(makeInput({ id: 'post', maxInstances: 4 }));
    p.setInstances('buoy', [mat4Identity(mat4()), { model: mat4Identity(mat4()), alpha: 0.5 }]);
    p.setInstances('post', [mat4Identity(mat4())]);
    const ctx = () => ({
      encoder: { beginRenderPass: vi.fn(() => makePass().pass) },
      swapView: {},
      depthView: {},
    }) as unknown as Parameters<typeof p.encode>[0];
    p.encode(ctx());
    // buoy: one opaque run + one translucent run; post: one draw.
    expect(p.stats).toMatchObject({ draws: 3, instances: 3, triangles: 2 * 2 + 1 });
    p.encode(ctx());
    expect(p.stats).toMatchObject({ draws: 3, instances: 3, triangles: 5 });
    p.setInstances('buoy', []);
    p.setInstances('post', []);
    p.encode(ctx());
    expect(p.stats).toMatchObject({ draws: 0, instances: 0, triangles: 0 });
  });

  it('pads an odd-length uint16 index upload to 4 bytes but still draws the real count (#672)', async () => {
    // WebGPU rejects a writeBuffer whose size is not a multiple of 4, and the
    // index buffer then stays zero-filled: every triangle collapses onto
    // vertex 0 and the primitive is invisible. The HD rower's meshopt output
    // has many primitives with an odd triangle count (3 × u16 = 6 B each), so
    // its head, neck, shoulders and arms vanished while the torso drew.
    const { device, queue } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    const indices = new Uint16Array([0, 1, 2]);
    p.register(makeInput({ id: 'odd', indices }));

    const sizes = (device.createBuffer as unknown as { mock: { calls: [GPUBufferDescriptor][] } }).mock.calls
      .filter(([d]) => d.label === 'sceneryMesh:odd-idx')
      .map(([d]) => d.size);
    expect(sizes).toEqual([8]);

    const writes = (queue.writeBuffer as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    for (const call of writes) {
      const data = call[2] as ArrayBufferView;
      const size = (call[4] as number | undefined) ?? data.byteLength;
      expect(size % 4, 'every writeBuffer is 4-byte aligned').toBe(0);
    }
    const idxWrite = writes.find((c) => (c[2] as ArrayBufferView) instanceof Uint16Array);
    expect(Array.from((idxWrite![2] as Uint16Array).subarray(0, 3))).toEqual([0, 1, 2]);

    p.setInstances('odd', [mat4Identity(mat4())]);
    const { pass, drawIndexed } = makePass();
    p.encode({
      encoder: { beginRenderPass: vi.fn(() => pass) },
      swapView: {},
      depthView: {},
    } as unknown as Parameters<typeof p.encode>[0]);
    expect(drawIndexed.mock.calls[0]![0]).toBe(3);
  });

  it('uploads a supplied per-vertex colour buffer verbatim', async () => {
    const { device, queue } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    // 3 vertices → 12 colour floats: part A brown, parts B/C green.
    const colors = new Float32Array([0.4, 0.26, 0.13, 1, 0.1, 0.6, 0.15, 1, 0.1, 0.6, 0.15, 1]);
    p.register(makeInput({ id: 'tree', colors }));
    const calls = (queue.writeBuffer as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    // The colour buffer is written with the exact array we supplied.
    expect(calls.some((c) => c[2] === colors)).toBe(true);
  });

  it('synthesizes a per-vertex colour buffer from baseColor when colors omitted', async () => {
    const { device, queue } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    // Default input has 3 vertices (9 position floats) and no colors.
    p.register(makeInput({ id: 'block', baseColor: [0.5, 0.25, 0.75, 1] }));
    const calls = (queue.writeBuffer as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    // The only length-12 Float32Array write is the synthesized colour buffer.
    const colourWrite = calls.find((c) => c[2] instanceof Float32Array && (c[2] as Float32Array).length === 12);
    expect(colourWrite).toBeTruthy();
    const arr = colourWrite![2] as Float32Array;
    expect(Array.from(arr.slice(0, 4))).toEqual([0.5, 0.25, 0.75, 1]);
    expect(Array.from(arr.slice(8, 12))).toEqual([0.5, 0.25, 0.75, 1]);
  });

  it('encode binds the colour vertex buffer at slot 2', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register(makeInput({ id: 'buoy' }));
    p.setInstances('buoy', [mat4Identity(mat4())]);
    const { pass, setVertexBuffer } = makePass();
    const beginRenderPass = vi.fn(() => pass);
    p.encode({
      encoder: { beginRenderPass },
      swapView: {},
      depthView: {},
    } as unknown as Parameters<typeof p.encode>[0]);
    expect(setVertexBuffer.mock.calls.some((c) => c[0] === 2)).toBe(true);
  });

  it('dispose destroys every registered mesh buffer and clears the registry', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register(makeInput({ id: 'buoy' }));
    expect(p.meshCount).toBe(1);
    p.dispose();
    expect(p.meshCount).toBe(0);
    // Calling dispose again is idempotent.
    p.dispose();
    expect(p.meshCount).toBe(0);
  });

  it('writeColors updates the colour buffer when the byte length matches (#578 FR2)', async () => {
    const { device, queue } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register(makeInput({ id: 'crew-top', positions: new Float32Array(9), normals: new Float32Array(9), indices: new Uint16Array([0, 1, 2]), baseColor: [0.1, 0.2, 0.3, 1] }));
    // Three vertices × 4 floats × 4 bytes = 48 bytes.
    const writesBefore = (queue.writeBuffer as unknown as { mock: { calls: unknown[][] } }).mock.calls.length;
    const next = new Float32Array(12);
    for (let i = 0; i < 12; i += 1) next[i] = 0.5;
    p.writeColors('crew-top', next);
    const writesAfter = (queue.writeBuffer as unknown as { mock: { calls: unknown[][] } }).mock.calls.length;
    expect(writesAfter - writesBefore).toBe(1);
  });

  it('writeColors is a no-op on byte-length mismatch (#578 safety)', async () => {
    const { device, queue } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register(makeInput({ id: 'crew-top', positions: new Float32Array(9), normals: new Float32Array(9), indices: new Uint16Array([0, 1, 2]), baseColor: [0.1, 0.2, 0.3, 1] }));
    const writesBefore = (queue.writeBuffer as unknown as { mock: { calls: unknown[][] } }).mock.calls.length;
    // Wrong vertex count — 8 floats instead of 12.
    p.writeColors('crew-top', new Float32Array(8));
    const writesAfter = (queue.writeBuffer as unknown as { mock: { calls: unknown[][] } }).mock.calls.length;
    expect(writesAfter).toBe(writesBefore);
  });

  it('writeColors on unknown ids is a no-op', async () => {
    const { device, queue } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    const writesBefore = (queue.writeBuffer as unknown as { mock: { calls: unknown[][] } }).mock.calls.length;
    p.writeColors('nope', new Float32Array(4));
    const writesAfter = (queue.writeBuffer as unknown as { mock: { calls: unknown[][] } }).mock.calls.length;
    expect(writesAfter).toBe(writesBefore);
  });

  // The shader used to blend each tree fragment with the pale fog colour
  // `(0.72, 0.78, 0.82)` at the full exponential mix (`f` up to 1.0), so a
  // tree 60 m from the camera read as a near-pure pale-blue silhouette with
  // only a hint of leaf colour (frame.fog baseline `[0.001, 0.0005]` gives
  // `f ≈ 0.84` at 60 m). The maintainer filed this as "trees appear transparent" — the
  // trees were being bleached to the fog colour, not actually blended out.
  // The fix caps the mix at a modest ceiling so distant trees retain their
  // authored tint while still sitting under atmospheric haze.
  it('fogs distant trees with the shared aerial fog, capped below pure fog colour (#725 FR6)', () => {
    // The ceiling now lives in AERIAL_FOG_MAX (shaderSnippets), shared by every lit pass.
    expect(sceneryMeshWgsl).toMatch(/applyFog\(col,\s*in\.worldPos\s*-\s*frame\.camPos\)/);
  });

  it('fades far models into the sky over the ground\'s horizon range (#763 FR5, #764 FR7)', () => {
    expect(sceneryMeshWgsl).toContain('let hazed = mix(toSky, fogged, landAlpha(in.worldDist, frame.fog.z));');
    expect(sceneryMeshWgsl).toContain('mix(col, hazed, inst.fx.w)');
  });

  // #726 VP-08 FR3 — a model streamed in mid-ride fades in over 1.5 s,
  // driven by a per-mesh reveal uniform at group 1 binding 2.
  describe('reveal fade (#726 FR3)', () => {
    type Desc = { entries: { binding: number; resource: { buffer: unknown } }[] };
    const revealWrites = (queue: GPUQueue) =>
      (queue.writeBuffer as unknown as { mock: { calls: [GPUBuffer, number, Float32Array][] } }).mock.calls.filter(
        // #1146 FR1 — the reveal vec4 is followed by the motion vec4.
        ([, , data]) => data instanceof Float32Array && data.length === 8 && data[1] === SCENERY_REVEAL_SECONDS,
      );

    it('binds one reveal uniform at binding 2 in both bind groups', async () => {
      const { device, bindGroups } = makeDevice();
      const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
      p.register(makeInput({ id: 'boathouse' }));
      // The mesh's own groups (the frame groups carry the #847 season at binding 2).
      const meshGroups = (bindGroups as (Desc & { label?: string })[]).filter(
        (d) => d.label?.startsWith('sceneryMesh:') && d.entries.some((e) => e.binding === 2),
      );
      expect(meshGroups).toHaveLength(2);
      const reveal = meshGroups.map((d) => d.entries.find((e) => e.binding === 2)?.resource.buffer);
      expect(reveal[0]).toBeDefined();
      expect(reveal[1]).toBe(reveal[0]);
    });

    it('writes the registration time when the model is revealed mid-ride', async () => {
      const { device, queue } = makeDevice();
      const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
      p.register(makeInput({ id: 'boathouse', revealAt: 42.5 }));
      const w = revealWrites(queue);
      expect(w).toHaveLength(1);
      expect(Array.from(w[0]![2]).slice(0, 4)).toEqual([42.5, SCENERY_REVEAL_SECONDS, SCENERY_VISIBILITY_METRES, 0]);
    });

    it('draws a mesh registered without revealAt at full opacity from the first frame', async () => {
      const { device, queue } = makeDevice();
      const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
      p.register(makeInput({ id: 'boat' }));
      expect(revealWrites(queue)[0]![2][0]).toBe(ALWAYS_REVEALED);
    });

    it('destroys the reveal buffer on dispose', async () => {
      const created: GPUBuffer[] = [];
      const { device } = makeDevice();
      (device.createBuffer as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => {
        const b = makeBuffer();
        created.push(b);
        return b;
      });
      const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
      p.register(makeInput({ id: 'boathouse', revealAt: 1 }));
      p.dispose();
      for (const b of created) expect(b.destroy).toHaveBeenCalled();
    });

    it('the fragment shader dithers instances out until their reveal alpha reaches 1', () => {
      expect(sceneryMeshWgsl).toMatch(/@group\(1\)\s*@binding\(2\)\s*var<uniform>\s*meshParams\s*:\s*MeshParams/);
      expect(sceneryMeshWgsl).toMatch(/let reveal = meshParams\.reveal;/);
      expect(sceneryMeshWgsl).toMatch(/frame\.time\s*-\s*reveal\.x/);
      expect(sceneryMeshWgsl).toMatch(/in\.worldDist\s*>\s*reveal\.z/);
      expect(sceneryMeshWgsl).toMatch(/discard/);
    });
  });

  it('encode is a no-op after dispose', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register(makeInput({ id: 'buoy' }));
    p.setInstances('buoy', [mat4Identity(mat4())]);
    p.dispose();
    const beginRenderPass = vi.fn();
    p.encode({ encoder: { beginRenderPass } } as unknown as Parameters<typeof p.encode>[0]);
    expect(beginRenderPass).not.toHaveBeenCalled();
  });

  // #728 VP-10 FR1/FR2 and #713 D3a: the ghost and the fleet draw the
  // player's scull GLB as further instances of the same primitives, each
  // with its own tint, opacity and rim.
  describe('per-instance style (#728, #713 D3a)', () => {
    const writes = (queue: GPUQueue) =>
      (queue.writeBuffer as unknown as { mock: { calls: [GPUBuffer, number, Float32Array][] } }).mock.calls;
    const encode = (p: Awaited<ReturnType<typeof createSceneryMeshPass>>) => {
      const m = makePass();
      p.encode({
        encoder: { beginRenderPass: vi.fn(() => m.pass) },
        swapView: {},
        depthView: {},
      } as unknown as Parameters<typeof p.encode>[0]);
      return m;
    };

    it('packs a model, a tint, an effect and a paint vec4 per instance (112 B)', async () => {
      expect(SCENERY_INSTANCE_BYTES).toBe(112);
      const { device, queue } = makeDevice();
      const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
      p.register(makeInput({ id: 'hull', maxInstances: 2 }));
      // The pass reuses one scratch array, so keep a copy of each write.
      const copies: Float32Array[] = [];
      (queue.writeBuffer as unknown as ReturnType<typeof vi.fn>).mockImplementation(
        (_b: GPUBuffer, _o: number, data: Float32Array) => { copies.push(Float32Array.from(data)); },
      );
      const before = writes(queue).length;
      p.setInstances('hull', [
        mat4Identity(mat4()),
        { model: mat4Identity(mat4()), tint: [0.6, 1, 0.3, 1], alpha: 0.6, rim: 0.8, flat: 1 },
      ]);
      const w = writes(queue).slice(before);
      expect(w).toHaveLength(1);
      expect(w[0]![1]).toBe(0);
      const both = copies[copies.length - 1];
      expect(both!.length).toBe(2 * 28);
      // An unstyled instance keeps its authored colour, fully opaque, unpainted.
      // fx.w is the share of the distance haze it takes: all of it by default.
      expect(Array.from(both!.slice(16, 28))).toEqual([0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0]);
      expect(Array.from(both!.slice(28 + 16, 28 + 24)).map((v) => Number(v.toFixed(3)))).toEqual([0.6, 1, 0.3, 1, 0.6, 0.8, 1, 1]);
      p.setInstances('hull', [{ model: mat4Identity(mat4()), tint: [0, 0, 0, 1], haze: 0 }]);
      expect(copies[copies.length - 1]![23]).toBe(0);
      // #1142 FR3 — a blade's paint rides in the fourth vec4, exactly.
      p.setInstances('hull', [{ model: mat4Identity(mat4()), paint: [2, 0x1f4d35, 0xf2f2f0, 0] }]);
      expect(Array.from(copies[copies.length - 1]!.slice(24, 28))).toEqual([2, 0x1f4d35, 0xf2f2f0, 0]);
    });

    it('draws opaque instances first and translucent ones after, with their own pipeline', async () => {
      const { device } = makeDevice();
      const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
      p.register(makeInput({ id: 'hull', maxInstances: 4 }));
      p.register(makeInput({ id: 'oar', maxInstances: 4 }));
      const ghost = { model: mat4Identity(mat4()), tint: [0.6, 1, 0.3, 1] as const, alpha: 0.6 };
      p.setInstances('hull', [mat4Identity(mat4()), ghost, mat4Identity(mat4()), mat4Identity(mat4())]);
      p.setInstances('oar', [mat4Identity(mat4()), ghost]);
      const { drawIndexed, setPipeline } = encode(p);
      // [indexCount, instanceCount, firstIndex, baseVertex, firstInstance]
      const calls = drawIndexed.mock.calls.map((c) => [c[1], c[4] ?? 0]);
      expect(calls).toEqual([
        [1, 0], [2, 2], // hull: player, then the two fleet boats
        [1, 0], // oar: player
        [1, 1], // hull: ghost
        [1, 1], // oar: ghost
      ]);
      expect(setPipeline).toHaveBeenCalledTimes(2);
      expect(setPipeline.mock.calls[0]![0]).not.toBe(setPipeline.mock.calls[1]![0]);
    });

    it('defers the translucent draws to their own pass, after the water (water-reflections)', async () => {
      const { device } = makeDevice();
      const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
      p.register(makeInput({ id: 'hull', maxInstances: 4 }));
      const ghost = { model: mat4Identity(mat4()), tint: [0.6, 1, 0.3, 1] as const, alpha: 0.6 };
      p.setInstances('hull', [mat4Identity(mat4()), ghost]);
      p.setTranslucentDeferred(true);
      const main = encode(p);
      expect(main.drawIndexed.mock.calls.map((c) => [c[1], c[4] ?? 0])).toEqual([[1, 0]]);
      expect(main.setPipeline).toHaveBeenCalledTimes(1);
      const later = makePass();
      p.translucentPass.encode({
        encoder: { beginRenderPass: vi.fn(() => later.pass) },
        swapView: {},
        depthView: {},
      } as unknown as Parameters<typeof p.encode>[0]);
      expect(p.translucentPass.name).toBe('sceneryMesh-translucent');
      expect(later.drawIndexed.mock.calls.map((c) => [c[1], c[4] ?? 0])).toEqual([[1, 1]]);
      expect(later.setPipeline).toHaveBeenCalledTimes(1);
    });

    it('leaves the translucent pass idle while the draws stay in the main pass', async () => {
      const { device } = makeDevice();
      const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
      p.register(makeInput({ id: 'hull', maxInstances: 4 }));
      p.setInstances('hull', [mat4Identity(mat4()), { model: mat4Identity(mat4()), tint: [0.6, 1, 0.3, 1], alpha: 0.6 }]);
      const begin = vi.fn(() => makePass().pass);
      p.translucentPass.encode({ encoder: { beginRenderPass: begin }, swapView: {}, depthView: {} } as unknown as Parameters<typeof p.encode>[0]);
      expect(begin).not.toHaveBeenCalled();
      expect(encode(p).drawIndexed).toHaveBeenCalledTimes(2);
      // Deferred, but nothing translucent: no pass at all.
      p.setInstances('hull', [mat4Identity(mat4())]);
      p.setTranslucentDeferred(true);
      p.translucentPass.encode({ encoder: { beginRenderPass: begin }, swapView: {}, depthView: {} } as unknown as Parameters<typeof p.encode>[0]);
      expect(begin).not.toHaveBeenCalled();
    });

    it('builds the translucent pipeline with alpha blending and no depth write', async () => {
      const { device } = makeDevice();
      await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
      const descs = (device.createRenderPipeline as unknown as { mock: { calls: [GPURenderPipelineDescriptor][] } }).mock.calls.map((c) => c[0]);
      const translucent = descs.find((d) => d.label === 'sceneryMesh-translucent');
      expect(translucent).toBeDefined();
      expect(translucent!.depthStencil?.depthWriteEnabled).toBe(false);
      expect((translucent!.fragment!.targets as GPUColorTargetState[])[0]!.blend?.color.dstFactor).toBe('one-minus-src-alpha');
    });

    it('skips the translucent pipeline when nothing is translucent', async () => {
      const { device } = makeDevice();
      const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
      p.register(makeInput({ id: 'hull', maxInstances: 2 }));
      p.setInstances('hull', [mat4Identity(mat4()), { model: mat4Identity(mat4()), tint: [1, 0, 0, 1] }]);
      const { drawIndexed, setPipeline } = encode(p);
      expect(setPipeline).toHaveBeenCalledTimes(1);
      expect(drawIndexed.mock.calls.map((c) => c[1])).toEqual([2]);
    });

    it('reads the same 112 B instance record in the lit and the shadow shaders', () => {
      for (const src of [sceneryMeshWgsl, sceneryMeshDepthWgsl]) {
        expect(src).toMatch(/struct SceneryInstance\s*\{[^}]*model:\s*mat4x4<f32>[^}]*tint:\s*vec4<f32>[^}]*fx:\s*vec4<f32>[^}]*paint:\s*vec4<f32>/);
        expect(src).toMatch(/array<SceneryInstance>/);
      }
    });

    it('applies the tint, a fresnel rim and the opacity in the lit shader', () => {
      expect(sceneryMeshWgsl).toMatch(/mix\(\s*lit\s*,[^;]*inst\.tint/);
      expect(sceneryMeshWgsl).toMatch(/fresnel/);
      // fresnel^4: the rim stays on the silhouette, off the hull's sides.
      expect(sceneryMeshWgsl).toMatch(/pow\([^;]*abs\(dot\(n, v\)\)[^;]*,\s*4\.0\)/);
      expect(sceneryMeshWgsl).toMatch(/inst\.fx\.x/);
    });

    it('paints a blade from its instance paint, and weaves a carbon loom (#1142)', () => {
      expect(sceneryMeshWgsl).toMatch(/in\.uv\.z > 3\.5 && in\.uv\.z < 4\.5 && paint\.x > 0\.5/);
      expect(sceneryMeshWgsl).toMatch(/bladeAccentAt\(u32\(paint\.x \+ 0\.5\), in\.uv\.xy\)/);
      expect(sceneryMeshWgsl).toMatch(/unpackSrgbLinear\(paint\.y\)[^;]*unpackSrgbLinear\(paint\.z\)/);
      expect(sceneryMeshWgsl).toMatch(/in\.uv\.z > 4\.5 && in\.uv\.z < 5\.5/);
      // Only bare carbon shows its weave; a painted or timber loom does not read as rope.
      expect(sceneryMeshWgsl).toMatch(/let k = 0\.22 \* bare \*/);
      // Leaves stay uv.z 2 and 3 (and cards 6, 7), so a blade or loom is never read as a crown.
      expect(sceneryMeshWgsl).toMatch(/let leaf = \(in\.uv\.z > 1\.5 && in\.uv\.z < 3\.5\) \|\| card;/);
      expect(sceneryMeshWgsl).toMatch(/let card = in\.uv\.z > 5\.5;/);
    });

    it('scales the distance haze by the instance share, so the ghost can opt out', () => {
      expect(sceneryMeshWgsl).toMatch(/mix\(col,\s*hazed,\s*inst\.fx\.w\)/);
    });
  });
});

// #736 VP-18 FR3 — a model of many primitives shares one instance buffer and
// goes up in one write a frame.
describe('instance groups', () => {
  const setup = async () => {
    const { device, queue, bindGroups } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    const calls = (queue.writeBuffer as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    return { device, p, calls, bindGroups };
  };

  it('uploads every mesh in the group with one write, at its own aligned slot', async () => {
    const { device, p, calls, bindGroups } = await setup();
    p.reserveInstanceGroup('scull', 3, 2);
    for (let i = 0; i < 3; i += 1) {
      p.register({ ...makeInput({ id: `g:${i}` }), instanceGroup: { name: 'scull', index: i } });
    }
    const groupBuffer = (device.createBuffer as unknown as { mock: { results: { value: GPUBuffer }[] } }).mock.results
      .map((r) => r.value)
      .find((_, k) => ((device.createBuffer as unknown as { mock: { calls: [GPUBufferDescriptor][] } }).mock.calls[k]![0].label === 'sceneryMesh:scull-inst'));
    expect(groupBuffer).toBeDefined();

    const before = calls.length;
    for (let i = 0; i < 3; i += 1) {
      const m = mat4Identity(mat4());
      m[12] = i + 1;
      p.setInstances(`g:${i}`, [m]);
    }
    expect(calls.length - before, 'nothing written until the flush').toBe(0);
    p.flushInstanceGroups();
    expect(calls.length - before).toBe(1);
    const [buffer, offset, data] = calls.at(-1) as [GPUBuffer, number, Float32Array];
    expect(buffer).toBe(groupBuffer);
    expect(offset).toBe(0);
    // Slots are 2 instances × 112 B = 224 B, padded to the 256 B storage-offset
    // alignment; #1149 — the write stops after the last instance set.
    expect(data.byteLength).toBe(2 * 256 + SCENERY_INSTANCE_BYTES);
    for (let i = 0; i < 3; i += 1) expect(data[(i * 256) / 4 + 12]).toBe(i + 1);

    // Each mesh binds its own slot of the shared buffer.
    const entries = bindGroups
      .map((d) => d as GPUBindGroupDescriptor)
      .filter((d) => /^sceneryMesh:g:\d-bg$/.test(d.label ?? ''))
      .map((d) => (Array.from(d.entries)[0]!.resource as GPUBufferBinding));
    expect(entries.map((e) => e.offset)).toEqual([0, 256, 512]);
    expect(entries.every((e) => e.buffer === groupBuffer && e.size === 2 * SCENERY_INSTANCE_BYTES)).toBe(true);

    // Nothing changed since: the next flush writes nothing.
    p.flushInstanceGroups();
    expect(calls.length - before).toBe(1);
  });

  it('writes only the span touched since the last flush, and skips empty-to-empty updates (#1149)', async () => {
    const { p, calls } = await setup();
    p.reserveInstanceGroup('scull', 3, 2);
    for (let i = 0; i < 3; i += 1) {
      p.register({ ...makeInput({ id: `g:${i}` }), instanceGroup: { name: 'scull', index: i } });
    }
    for (let i = 0; i < 3; i += 1) p.setInstances(`g:${i}`, [mat4Identity(mat4())]);
    p.flushInstanceGroups();
    const before = calls.length;
    // Only the middle slot moves.
    const m = mat4Identity(mat4());
    m[12] = 7;
    p.setInstances('g:1', [m]);
    p.flushInstanceGroups();
    expect(calls.length - before).toBe(1);
    const [, offset, data] = calls.at(-1) as [GPUBuffer, number, Float32Array];
    expect(offset).toBe(256);
    expect(data.byteLength).toBe(SCENERY_INSTANCE_BYTES);
    expect(data[12]).toBe(7);
    // A slot emptied writes its old span once (zeros), then empty-to-empty is a no-op.
    p.setInstances('g:2', []);
    p.flushInstanceGroups();
    expect(calls.length - before).toBe(2);
    p.setInstances('g:2', []);
    p.flushInstanceGroups();
    expect(calls.length - before).toBe(2);
  });

  it('reports each grouped mesh with its own byte range for the shadow pass', async () => {
    const { p } = await setup();
    p.reserveInstanceGroup('scull', 2, 2);
    p.register({ ...makeInput({ id: 'a' }), instanceGroup: { name: 'scull', index: 0 } });
    p.register({ ...makeInput({ id: 'b' }), instanceGroup: { name: 'scull', index: 1 } });
    p.setInstances('a', [mat4Identity(mat4())]);
    p.setInstances('b', [mat4Identity(mat4())]);
    const seen: { id: string; offset: number; size: number }[] = [];
    p.forEachActiveShadowCaster((m) => seen.push({ id: m.id, offset: m.instanceOffset, size: m.instanceSize }));
    expect(seen).toEqual([
      { id: 'a', offset: 0, size: 2 * SCENERY_INSTANCE_BYTES },
      { id: 'b', offset: 256, size: 2 * SCENERY_INSTANCE_BYTES },
    ]);
  });

  it('refuses a slot the group does not have', async () => {
    const { p } = await setup();
    p.reserveInstanceGroup('scull', 1, 2);
    expect(() => p.register({ ...makeInput({ id: 'x' }), instanceGroup: { name: 'scull', index: 1 } })).toThrow(/no slot 1/);
    expect(() => p.register({ ...makeInput({ id: 'y' }), instanceGroup: { name: 'missing', index: 0 } })).toThrow(/missing/);
  });
});

describe('vertex bindings (#1149)', () => {
  it('binds the shared default UV and AO buffers once per pass, not once per mesh', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    for (const id of ['a', 'b', 'c']) {
      p.register(makeInput({ id }));
      p.setInstances(id, [mat4Identity(mat4())]);
    }
    const parts = makePass();
    p.encode({ encoder: { beginRenderPass: vi.fn(() => parts.pass) }, swapView: {}, depthView: {} } as unknown as Parameters<typeof p.encode>[0]);
    const slots = (parts.setVertexBuffer.mock.calls as [number, GPUBuffer][]).map(([slot]) => slot);
    // Positions, normals and colours are per mesh; UV (3) and AO (4) are the shared defaults.
    expect(slots.filter((s) => s === 0)).toHaveLength(3);
    expect(slots.filter((s) => s === 3)).toHaveLength(1);
    expect(slots.filter((s) => s === 4)).toHaveLength(1);
    expect(parts.drawIndexed).toHaveBeenCalledTimes(3);
  });
});

describe('shadow receive (#734 FR4)', () => {
  const shadow = { uniforms: makeBuffer(), atlasView: {} as GPUTextureView, cmpSampler: {} as GPUSampler };
  const encodeWith = (p: Awaited<ReturnType<typeof createSceneryMeshPass>>) => {
    const parts = makePass();
    const beginRenderPass = vi.fn(() => parts.pass);
    p.encode({ encoder: { beginRenderPass }, swapView: {}, depthView: {} } as unknown as Parameters<typeof p.encode>[0]);
    return { ...parts, beginRenderPass };
  };

  it('samples the shadow atlas at group 2 with a normal offset when receiving', async () => {
    const { device } = makeDevice();
    await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer(), receiveShadows: true });
    const code = (device.createShaderModule as unknown as { mock: { calls: [{ code: string }][] } }).mock.calls[0]![0].code;
    expect(code).toContain('@group(2) @binding(1) var shadowAtlas: texture_depth_2d;');
    expect(code).not.toContain('@group(1) @binding(1) var shadowAtlas');
    expect(code).toMatch(/fn sceneryShadow\([^)]*\) -> f32 \{\s*return sampleShadow\(worldPos \+ n \* 0\.080, viewZ\);/);
    const groups = (new WgslReflect(code) as unknown as { getBindGroups(): Array<unknown[] | undefined> }).getBindGroups();
    expect(groups[2]?.filter(Boolean)).toHaveLength(3);
  });

  it('keeps basic/low as before: no atlas, every point fully lit', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    const code = (device.createShaderModule as unknown as { mock: { calls: [{ code: string }][] } }).mock.calls[0]![0].code;
    expect(code).not.toContain('shadowAtlas');
    expect(code).toMatch(/fn sceneryShadow\([^)]*\) -> f32 \{\s*return 1\.0;/);
    expect(p.receivesShadows).toBe(false);
    p.setShadow(shadow);
    p.register(makeInput({ id: 'buoy' }));
    p.setInstances('buoy', [mat4Identity(mat4())]);
    const { setBindGroup } = encodeWith(p);
    expect(setBindGroup.mock.calls.map((c) => c[0])).not.toContain(2);
  });

  it('binds the atlas on both pipelines once it is handed over, and waits for it', async () => {
    const { device, bindGroups } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer(), receiveShadows: true });
    p.register(makeInput({ id: 'scull' }));
    p.setInstances('scull', [mat4Identity(mat4()), { model: mat4Identity(mat4()), alpha: 0.5 }]);
    expect(encodeWith(p).beginRenderPass).not.toHaveBeenCalled();
    p.setShadow(shadow);
    const shadowGroups = (bindGroups as GPUBindGroupDescriptor[]).filter((d) => String(d.label).includes('shadow'));
    expect(shadowGroups.map((d) => d.label)).toEqual(['sceneryMesh-shadow', 'sceneryMesh-translucent-shadow']);
    expect([...shadowGroups[0]!.entries].map((e) => e.binding)).toEqual([0, 1, 2]);
    const { setBindGroup, drawIndexed } = encodeWith(p);
    expect(drawIndexed).toHaveBeenCalled();
    // Opaque pipeline and translucent pipeline each set group 2.
    expect(setBindGroup.mock.calls.filter((c) => c[0] === 2)).toHaveLength(2);
  });

  it('masks only the sun term with the shadow, never the ambient', () => {
    // `eave-shade` scales the sun term alone, as the shadow map does.
    expect(sceneryMeshWgsl).toContain('let sunLit = sceneryShadow(in.worldPos, in.viewZ, n) * eaveSun;');
    // #1040 FR1 — shade fold includes a per-vertex AO multiplier; the
    // ambient + sun composition is unchanged.
    // `sky-ibl` routes the shadow through `sunVis` (sunLit, eased by the
    // conditions' shadow strength), still on the sun term alone.
    expect(sceneryMeshWgsl).toContain('var sunVis = sunLit;');
    expect(sceneryMeshWgsl).toContain('select(ambientLit + halfLambert * halfLambert * 0.75 * sunVis * sunTint, leafShade, leaf)');
    expect(sceneryMeshWgsl).toContain('foliageShade(n.y, halfLambert, sunVis)');
  });
});

describe('graphics-overhaul lighting flags (docs/graphics-roadmap.md)', () => {
  it('compiles each flag into a WGSL constant, off when omitted', async () => {
    const { sceneryFeatureWgsl } = await import('../sceneryMesh');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(sceneryFeatureWgsl(undefined)).toBe(
      'const SKY_IBL: bool = false;\nconst SCENERY_PBR: bool = false;\nconst CARD_A2C: bool = false;\nconst KIT_GRASS: bool = false;\nconst TEMPORAL_DITHER: bool = false;\nconst GLASS_VARIETY: bool = false;\nconst WINDOW_DETAIL: bool = false;\nconst SASH_RAILS: bool = false;\nconst KIT_WEATHERING: bool = false;\nconst WALL_VARIETY: bool = false;\nconst INDUSTRIAL_CLADDING: bool = false;\nconst WORKS_COLOURS: bool = false;\nconst TERRACE_UNITS: bool = false;\nconst GROUND_SHOPS: bool = false;\nconst MASONRY_PALETTE: bool = false;\nconst GLASS_OCCLUSION: bool = false;\nconst GLASS_STREET = vec3<f32>(0.11, 0.12, 0.11);\nconst GLASS_ROOM_DAYLIGHT: f32 = 0.2;\nconst FLAT_ROOFS: bool = false;\nconst FLAT_ROOF_MIN_NY: f32 = 0.995;\nconst WINDOW_CURTAINS: bool = false;\nconst BRICK_TONES: bool = false;\nconst STREET_DOORS: bool = false;\nconst CURTAIN_WALL: bool = false;\nconst SURROUND_FIT: bool = false;\nconst SHOP_FIT: bool = false;\nconst SHOP_FIT_MIN: f32 = 0.85;\nconst SHOP_FIT_MAX: f32 = 1.2;\nconst SHOP_FIT_LIGHT: f32 = 0.32;\nconst SHOP_GLASS: bool = false;\nconst SHOP_ROOM_LIGHT: f32 = 0.45;\nconst SHOP_ROOM_DAYLIGHT: f32 = 0.25;\nconst SHOP_ROOM_GLOW: f32 = 1.6;\nconst SHOP_REFLECT_MIN: f32 = 0.12;\nconst WALL_BOUNCE: bool = false;\nconst WALL_BOUNCE_K: f32 = 0.24;\nconst ROOF_PALETTE: bool = false;\nconst STONE_TRIM: bool = false;\nconst STONE_TRIM_MIN: f32 = 0.66;\nconst ROOF_GARDENS: bool = false;\nconst PLANT_G_OVER_R: f32 = 1.5;\nconst PLANT_G_OVER_B: f32 = 2;\nconst STOREY_BANDS: bool = false;\nconst EAVE_CORNICES: bool = false;\nconst EAVE_SHADE: bool = false;\nconst ROOF_EAVES: bool = false;\nconst WINDOW_REVEALS: bool = false;\nconst TIMBER_TRIM: bool = false;\nconst TIMBER_CODE: u32 = 11u;\nconst TIMBER_PAINT = vec3<f32>(0.82, 0.8, 0.74);\nconst TIMBER_CREAM = vec3<f32>(0.78, 0.72, 0.58);\nconst WINDOW_SURROUNDS: bool = false;\nconst GROUND_CLIMATE: bool = false;\nconst CANOPY_DEPTH: bool = false;\nconst CARD_SHADE: bool = false;\nconst CARD_SHADE_GAIN: f32 = 1.26;\nconst CARD_EDGE: bool = false;\nconst KIT_GROUND_SEASON: bool = false;\nconst WINTER_BARE: bool = false;\nconst ROCK_SURFACE: bool = false;\n',
    );
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'sky-ibl,scenery-pbr').flags;
    expect(sceneryFeatureWgsl(on)).toBe(
      'const SKY_IBL: bool = true;\nconst SCENERY_PBR: bool = true;\nconst CARD_A2C: bool = false;\nconst KIT_GRASS: bool = false;\nconst TEMPORAL_DITHER: bool = false;\nconst GLASS_VARIETY: bool = false;\nconst WINDOW_DETAIL: bool = false;\nconst SASH_RAILS: bool = false;\nconst KIT_WEATHERING: bool = false;\nconst WALL_VARIETY: bool = false;\nconst INDUSTRIAL_CLADDING: bool = false;\nconst WORKS_COLOURS: bool = false;\nconst TERRACE_UNITS: bool = false;\nconst GROUND_SHOPS: bool = false;\nconst MASONRY_PALETTE: bool = false;\nconst GLASS_OCCLUSION: bool = false;\nconst GLASS_STREET = vec3<f32>(0.11, 0.12, 0.11);\nconst GLASS_ROOM_DAYLIGHT: f32 = 0.2;\nconst FLAT_ROOFS: bool = false;\nconst FLAT_ROOF_MIN_NY: f32 = 0.995;\nconst WINDOW_CURTAINS: bool = false;\nconst BRICK_TONES: bool = false;\nconst STREET_DOORS: bool = false;\nconst CURTAIN_WALL: bool = false;\nconst SURROUND_FIT: bool = false;\nconst SHOP_FIT: bool = false;\nconst SHOP_FIT_MIN: f32 = 0.85;\nconst SHOP_FIT_MAX: f32 = 1.2;\nconst SHOP_FIT_LIGHT: f32 = 0.32;\nconst SHOP_GLASS: bool = false;\nconst SHOP_ROOM_LIGHT: f32 = 0.45;\nconst SHOP_ROOM_DAYLIGHT: f32 = 0.25;\nconst SHOP_ROOM_GLOW: f32 = 1.6;\nconst SHOP_REFLECT_MIN: f32 = 0.12;\nconst WALL_BOUNCE: bool = false;\nconst WALL_BOUNCE_K: f32 = 0.24;\nconst ROOF_PALETTE: bool = false;\nconst STONE_TRIM: bool = false;\nconst STONE_TRIM_MIN: f32 = 0.66;\nconst ROOF_GARDENS: bool = false;\nconst PLANT_G_OVER_R: f32 = 1.5;\nconst PLANT_G_OVER_B: f32 = 2;\nconst STOREY_BANDS: bool = false;\nconst EAVE_CORNICES: bool = false;\nconst EAVE_SHADE: bool = false;\nconst ROOF_EAVES: bool = false;\nconst WINDOW_REVEALS: bool = false;\nconst TIMBER_TRIM: bool = false;\nconst TIMBER_CODE: u32 = 11u;\nconst TIMBER_PAINT = vec3<f32>(0.82, 0.8, 0.74);\nconst TIMBER_CREAM = vec3<f32>(0.78, 0.72, 0.58);\nconst WINDOW_SURROUNDS: bool = false;\nconst GROUND_CLIMATE: bool = false;\nconst CANOPY_DEPTH: bool = false;\nconst CARD_SHADE: bool = false;\nconst CARD_SHADE_GAIN: f32 = 1.26;\nconst CARD_EDGE: bool = false;\nconst KIT_GROUND_SEASON: bool = false;\nconst WINTER_BARE: bool = false;\nconst ROCK_SURFACE: bool = false;\n',
    );
    // `glass-variety`: a pane's look keyed on its decoder id and the building's seed, not a world cell.
    const glass = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'scenery-pbr,glass-variety').flags;
    expect(sceneryFeatureWgsl(glass)).toContain('const GLASS_VARIETY: bool = true;');
    const glassBranch = sceneryMeshWgsl.slice(sceneryMeshWgsl.indexOf('if (SCENERY_PBR && isWindow) {'), sceneryMeshWgsl.indexOf('if (isWindow) {'));
    expect(glassBranch).toContain('if (GLASS_VARIETY) {');
    expect(glassBranch).toContain('let ph = fract(sin(paneId * 91.7 + bSeed * 37.3) * 43758.5453);');
    expect(glassBranch).not.toContain('worldPos');
    // The pane's id is the integer part of uv.y (`markWindowPanes`).
    expect(sceneryMeshWgsl).toContain('let paneId = (floor(in.uv.y) + 0.5) / PANE_ID_BUCKETS;');
    // `window-detail` — frames, bars and the room, sized from the pane's derivatives.
    const detailed = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'scenery-pbr,window-detail').flags;
    expect(sceneryFeatureWgsl(detailed)).toContain('const WINDOW_DETAIL: bool = true;');
    expect(glassBranch).toContain('if (WINDOW_DETAIL && wdRoom.w > 0.0) {');
    // Framed and roomed where the derivatives are taken, so only a vec4 and a scalar stay live (registers).
    const early = sceneryMeshWgsl.slice(0, sceneryMeshWgsl.indexOf('if (SCENERY_PBR && isWindow) {'));
    expect(early).toContain('frameK = windowFrame(fx, fy, fW, fH, fp, windowStyleOf(bSeed), W, H);');
    expect(early).toContain('let room = windowRoom(x, y, dRoom, W, H, roomH);');
    expect(glassBranch).toContain('if (WINDOW_DETAIL && frameK > 0.0) {');
    // The dusk rooms light by the pane too under the flag, so no window is half lit.
    expect(sceneryMeshWgsl).toMatch(/let h = select\(\s*fract\(sin\(dot\(cell,[^;]*fract\(sin\(paneId \* 53\.1 \+ bSeed \* 19\.7\)[^;]*GLASS_VARIETY,\s*\);/);
    // `kit-weathering` — metre-scale wear on the atlas walls, the formwork
    // joints on a deck (no roof code), not on a roof seen from above.
    const worn = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'kit-weathering').flags;
    expect(sceneryFeatureWgsl(worn)).toContain('const KIT_WEATHERING: bool = true;');
    expect(sceneryMeshWgsl).toContain('if (KIT_WEATHERING && !up) {');
    // `wall-variety` — buildings only (a roof code or a d-osm palette tint), never a bridge deck.
    const varied = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'wall-variety').flags;
    expect(sceneryFeatureWgsl(varied)).toContain('const WALL_VARIETY: bool = true;');
    expect(sceneryMeshWgsl).toContain('if (WALL_VARIETY && (roofCode > 0u || instances[in.instance].tint.a < 0.0)) {');
    // `industrial-cladding` — only on a works (the class bit above the atlas codes), only on walls.
    const works = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'industrial-cladding').flags;
    expect(sceneryFeatureWgsl(works)).toContain('const INDUSTRIAL_CLADDING: bool = true;');
    // A bit, not a threshold: `terrace-units` packs above it.
    expect(sceneryMeshWgsl).toContain('let industrial = (codeAll / KIT_INDUSTRIAL_BIT) % 2u == 1u;');
    expect(sceneryMeshWgsl).not.toContain('>= KIT_INDUSTRIAL_BIT');
    // `terrace-units` — the house's seed drives the wall, window and frame looks; the roof keeps the row's.
    const rows = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'terrace-units').flags;
    expect(sceneryFeatureWgsl(rows)).toContain('const TERRACE_UNITS: bool = true;');
    expect(sceneryMeshWgsl).toContain('bSeed = buildingSeed(u32(instances[in.instance].paint.w + 0.5), in.worldPos, instances[in.instance].model, in.treeSeed);');
    expect(sceneryMeshWgsl).toContain('windowStyleOf(bSeed)');
    // `window-surrounds` — only with window-detail (it needs the pane's size), never on a works.
    const stone = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'window-surrounds').flags;
    expect(sceneryFeatureWgsl(stone)).toContain('const WINDOW_SURROUNDS: bool = false;');
    const stoneOn = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'window-surrounds,window-detail').flags;
    expect(sceneryFeatureWgsl(stoneOn)).toContain('const WINDOW_SURROUNDS: bool = true;');
    expect(sceneryMeshWgsl).toContain('if (WINDOW_SURROUNDS && !curtain && (u32(instances[in.instance].paint.w + 0.5) / KIT_INDUSTRIAL_BIT) % 2u == 0u) {');
    expect(sceneryMeshWgsl).toContain('lit = mix(lit, surroundStone(bSeed) * shade, surroundK);');
    // `eave-cornices` — walls the decoder marked, never a works or a roof.
    const cornices = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'eave-cornices').flags;
    expect(sceneryFeatureWgsl(cornices)).toContain('const EAVE_CORNICES: bool = true;');
    expect(sceneryMeshWgsl).toContain('if ((EAVE_CORNICES || STOREY_BANDS || EAVE_SHADE) && !up && !industrial && abs(in.uv.x - WALL_EAVE_MARK) < 0.5 && (roofCode > 0u || instances[in.instance].tint.a < 0.0)) {');
    expect(sceneryMeshWgsl).toContain('let mD = in.uv.y * length(instances[in.instance].model[1].xyz);');
    expect(sceneryMeshWgsl).toContain('let ec = eaveCornice(mD, mFp, bSeed);');
    // A marked wall is told by a value no GLB texcoord takes.
    expect(sceneryMeshWgsl).not.toContain('in.uv.x > 0.5 && (roofCode');
    // A shop storey takes over the kit's ground-floor glass.
    expect(sceneryMeshWgsl).toContain('albedo = surroundStone(bSeed) * icAffine.w + icAffine.rgb;');
    expect(sceneryMeshWgsl).toContain('in.color.r * WINDOW_B_OVER_R && !shopGlass;');
    // `flat-roofs` — a flat roof's covering by building.
    const fr = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'flat-roofs').flags;
    expect(sceneryFeatureWgsl(fr)).toContain('const FLAT_ROOFS: bool = true;');
    expect(sceneryFeatureWgsl({ ...fr, 'window-curtains': true })).toContain('const WINDOW_CURTAINS: bool = true;');
    expect(sceneryMeshWgsl).toContain('albedo = flatRoofDeck(in.worldPos.x, in.worldPos.z, bSeed, max(length(dWx), length(dWy)));');
    // `surround-fit` — window stone a smaller share of a small pane.
    const sfit = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'surround-fit').flags;
    expect(sceneryFeatureWgsl(sfit)).toContain('const SURROUND_FIT: bool = true;');
    // `shop-fit` — the shop storey by the model's height, goods behind the glass.
    const fit = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'shop-fit').flags;
    expect(sceneryFeatureWgsl(fit)).toContain('const SHOP_FIT: bool = true;');
    expect(sceneryMeshWgsl).toContain('clamp(length(instances[in.instance].model[1].xyz), SHOP_FIT_MIN, SHOP_FIT_MAX), SHOP_FIT && shopsI)');
    expect(sceneryMeshWgsl).toContain('roomLight = SHOP_FIT_LIGHT;');
    // `glass-occlusion` — level reflections fade to the street colour.
    const occ = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'glass-occlusion').flags;
    expect(sceneryFeatureWgsl(occ)).toContain('const GLASS_OCCLUSION: bool = true;');
    expect(sceneryMeshWgsl).toContain('env = mix(GLASS_STREET * lighting.ambient.rgb, env, smoothstep(0.02, 0.45, r.y));');
    // `shop-glass` — shopfront glass reflects over a lit interior, where the mask says.
    const shop = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'shop-glass').flags;
    expect(sceneryFeatureWgsl(shop)).toContain('const SHOP_GLASS: bool = true;');
    expect(sceneryMeshWgsl).toContain('shopG = gsGlass(uI, yI, fpI, bSeed);');
    expect(sceneryMeshWgsl).toContain('if (SHOP_GLASS && shopG.x > 0.0) {');
    // `wall-bounce` — bounce light on a kit wall in shade, never a leaf.
    const bounce = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'wall-bounce').flags;
    expect(sceneryFeatureWgsl(bounce)).toContain('const WALL_BOUNCE: bool = true;');
    expect(sceneryFeatureWgsl(DEFAULT_GRAPHICS_FEATURES)).toContain('const WALL_BOUNCE: bool = false;');
    expect(sceneryMeshWgsl).toContain('if (WALL_BOUNCE && paint.x < 0.5 && paint.w > 0.5 && in.uv.z < 0.5 && !leaf) {');
    // `masonry-palette` — the wall's own colour, before the grain, not a works.
    const masonry = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'masonry-palette').flags;
    expect(sceneryFeatureWgsl(masonry)).toContain('const MASONRY_PALETTE: bool = true;');
    expect(sceneryMeshWgsl).toContain('out.recolour = masonryRecolour(base, seed) / max(base, vec3<f32>(1e-3));');
    // The vertex colour stays authored, so the fragment's stone-trim and glazing tests never see a dark
    // brick's wall divided past 1 (which they read as stone and left cyan, Hamburg 2026-12-31).
    expect(sceneryMeshWgsl).not.toMatch(/out\.color = vec4<f32>\(c \* (masonry|roof)Recolour/);
    expect(sceneryMeshWgsl).toContain('var albedo = in.color.rgb * in.recolour *');
    expect(sceneryMeshWgsl).toContain('if (MASONRY_PALETTE && abs(ny) < 0.25) {');
    // `stone-trim` — the kit's stone trim (its one colour this light) keeps its
    // stone under the regional colours and the masonry palette.
    const trim = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'stone-trim').flags;
    expect(sceneryFeatureWgsl(trim)).toContain('const STONE_TRIM: bool = true;');
    expect(sceneryFeatureWgsl(DEFAULT_GRAPHICS_FEATURES)).toContain('const STONE_TRIM: bool = false;');
    expect(sceneryMeshWgsl).toContain('let trimV = STONE_TRIM && min(c.r, min(c.g, c.b)) > STONE_TRIM_MIN;');
    expect(sceneryMeshWgsl).toContain('if (!glazingV && !industrialV && !trimV && !plantV) {');
    expect(sceneryMeshWgsl).toContain('let trimR = STONE_TRIM && min(in.color.r, min(in.color.g, in.color.b)) > STONE_TRIM_MIN;');
        // `roof-gardens` — the terrace shrubs' leaf green (the kit's one colour
    // with green this far ahead) keeps its colour under the masonry palette,
    // the regional colours and the flat roofs' deck.
    const gardens = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'roof-gardens').flags;
    expect(sceneryFeatureWgsl(gardens)).toContain('const ROOF_GARDENS: bool = true;');
    expect(sceneryFeatureWgsl(DEFAULT_GRAPHICS_FEATURES)).toContain('const ROOF_GARDENS: bool = false;');
    expect(sceneryMeshWgsl).toContain('let plantV = ROOF_GARDENS && c.g > c.r * PLANT_G_OVER_R && c.g > c.b * PLANT_G_OVER_B;');
    expect(sceneryMeshWgsl).toContain('if (!glazingV && !industrialV && !trimV && !plantV) {');
    expect(sceneryMeshWgsl).toContain('let plantR = ROOF_GARDENS && in.color.g > in.color.r * PLANT_G_OVER_R && in.color.g > in.color.b * PLANT_G_OVER_B;');
    expect(sceneryMeshWgsl).toContain('if (!glazingR && !trimR && !plantR && lane > 0.5) {');
    expect(sceneryMeshWgsl).toContain('if (!glazingF && !plantF && (codeF / KIT_INDUSTRIAL_BIT) % 2u == 0u) {');
    // Which kit colours that is, linear: the leaf passes, the church spire's
    // copper and the balconies' grey do not.
    const lin = (v: number): number => (v / 255) ** 2.2;
    const plant = ([r, g, b]: readonly [number, number, number]): boolean => lin(g) > lin(r) * 1.5 && lin(g) > lin(b) * 2;
    expect(plant([79, 107, 55])).toBe(true);
    expect(plant([75, 90, 83])).toBe(false);
    expect(plant([167, 172, 170])).toBe(false);
    expect(plant([199, 179, 151])).toBe(false);
    // `roof-palette` — roofs and a mansard's steep slopes, each on its lane.
    const roofs = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'roof-palette').flags;
    expect(sceneryFeatureWgsl(roofs)).toContain('const ROOF_PALETTE: bool = true;');
    expect(sceneryMeshWgsl).toContain('out.recolour = roofRecolour(base, seed, roofC.r > roofC.b * 1.3) / max(base, vec3<f32>(1e-3));');
    // Absolute colours on a wall survive the regional multiplier applied later.
    expect(sceneryMeshWgsl).toContain('albedo = albedo * icAffine.w + icAffine.rgb / regionalWallMul(paint.z);');
    // `sash-rails` — a plain pane takes a sash's meeting rail.
    const rails = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'sash-rails').flags;
    expect(sceneryFeatureWgsl(rails)).toContain('const SASH_RAILS: bool = true;');
    // `timber-trim` — a clapboard wall's cornice and bands are painted boards, not stone.
    const timber = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'timber-trim').flags;
    expect(sceneryFeatureWgsl(timber)).toContain('const TIMBER_TRIM: bool = true;');
    expect(sceneryMeshWgsl).toContain('let mPaint = select(TIMBER_PAINT, TIMBER_CREAM, fract(bSeed * 7.31) < 0.3);');
    expect(sceneryMeshWgsl).toContain('let mStone = select(surroundStone(bSeed), mPaint, TIMBER_TRIM && code % 32u == TIMBER_CODE) / regionalWallMul(paint.z);');
    // `storey-bands` — on marked walls, in metres through the instance matrix.
    const bands = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'storey-bands').flags;
    expect(sceneryFeatureWgsl(bands)).toContain('const STOREY_BANDS: bool = true;');
    expect(sceneryMeshWgsl).toContain('var sb = storeyBands(sbY, mD, mFp, bSeed);');
    // `ground-shops` — shares the early affine slot with a works' cladding.
    const shops = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'ground-shops').flags;
    expect(sceneryFeatureWgsl(shops)).toContain('const GROUND_SHOPS: bool = true;');
    expect(sceneryMeshWgsl).toContain('let shopsI = GROUND_SHOPS && (codeI / KIT_SHOPS_BIT) % 2u == 1u;');
    expect(sceneryMeshWgsl).toContain('} else if (yI < 3.8 + fpI) {\n        icAffine = groundShops(uI, yI, fpI, bSeed);');
    expect(sceneryMeshWgsl).toContain('select(bSeed, in.treeSeed, up), up)');
    expect(sceneryMeshWgsl).toContain('if ((INDUSTRIAL_CLADDING || GROUND_SHOPS || CURTAIN_WALL) && !up) {');
    expect(sceneryMeshWgsl).toContain('albedo = albedo * icAffine.w + icAffine.rgb / regionalWallMul(paint.z);');
    expect(sceneryMeshWgsl).toContain('let wvY = select(in.worldPos.y - instances[in.instance].model[3].y, in.worldPos.z, up);');
    expect(sceneryMeshWgsl).toContain('albedo = albedo * wallVariety(wvY, wvU, max(length(dWx), length(dWy)), select(bSeed, in.treeSeed, up), up);');
    expect(sceneryMeshWgsl).toContain('kitWeathering(select(in.worldPos.x, in.worldPos.z, sideX), in.worldPos.y, max(length(dWx), length(dWy)), roofCode == 0u)');
    // `terrain-cliffs`: the kit's rock, told by its paint lane, wears the rock surface before the grass and season rules.
    const rocky = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'terrain-cliffs').flags;
    expect(sceneryFeatureWgsl(rocky)).toContain('const ROCK_SURFACE: bool = true;');
    expect(sceneryMeshWgsl).toContain('let rock = ROCK_SURFACE && paint.w < -0.5;');
    expect(sceneryMeshWgsl.indexOf('rockSurface(in.worldPos')).toBeLessThan(sceneryMeshWgsl.indexOf('let kitGround ='));
    expect(sceneryMeshWgsl).toContain('n = rockNormal(n, rockBump);');
    expect(sceneryMeshWgsl).toContain('if (turfed) { sunVis = mix(1.0, sunVis, ROCK_TURF_SHADOW); }');
    // Its turf is lit and shaded as the land's, stone where it is steep, and only where the model has it: none on the ledges.
    expect(sceneryMeshWgsl).toContain('turfed = isKitGrass(in.color.rgb) && side.y > ROCK_TURF_UP;');
    expect(sceneryMeshWgsl).toContain('const ROCK_TURF: vec3<f32> = vec3<f32>(0.042, 0.135, 0.02);');
    expect(sceneryMeshWgsl).toContain('select(albedo, ROCK_STONE, isKitGrass(in.color.rgb)) * surface.tone');
    // `bank-detail` carries its grass onto the kit's grassy ground.
    const bank = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'bank-detail').flags;
    expect(sceneryFeatureWgsl(bank)).toContain('const KIT_GRASS: bool = true;');
    // Cards get alpha-to-coverage only where the scene is multisampled.
    const cards = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'foliage-cards').flags;
    expect(sceneryFeatureWgsl(cards, 4)).toContain('const CARD_A2C: bool = true;');
    expect(sceneryFeatureWgsl(cards, 1)).toContain('const CARD_A2C: bool = false;');
    expect(sceneryFeatureWgsl(undefined, 4)).toContain('const CARD_A2C: bool = false;');
  });

  it('taa: the fade dither moves every frame, so TAA resolves it into a fade instead of a checkerboard', async () => {
    const { sceneryFeatureWgsl } = await import('../sceneryMesh');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    const taa = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'taa').flags;
    expect(sceneryFeatureWgsl(taa)).toContain('const TEMPORAL_DITHER: bool = true;');
    // One noise for the depth pre-pass and the lit pass, so they cut the same pixels.
    expect(sceneryMeshWgsl.match(/52\.9829189/g)).toHaveLength(1);
    expect(sceneryMeshWgsl.match(/ditherNoise\(in\.clip\.xy\)/g)).toHaveLength(2);
    // The per-frame shift is the TAA jitter in the projection: none without TAA.
    expect(sceneryMeshWgsl).toContain('if (TEMPORAL_DITHER) {');
    expect(sceneryMeshWgsl).toContain('frame.proj[2].xy');
  });

  it('town-furniture: lights a lamp post lantern (uv.z -1) with the hour\'s dusk glow, and nothing else', () => {
    expect(sceneryMeshWgsl).toContain('if (in.uv.z < -0.5 && in.uv.z > -1.5) {');
    expect(sceneryMeshWgsl).toContain('lit = lit + LAMP_LIGHT * vegetation.y * LAMP_GLOW;');
  });

  it('keeps every new term behind its constant, so the flags-off shader lights as before', () => {
    expect(sceneryMeshWgsl).toContain('if (SKY_IBL) {');
    expect(sceneryMeshWgsl).toContain('if (SCENERY_PBR && isWindow) {');
    // The kit's sentinel blue marks glass; it is not the pane's colour.
    expect(sceneryMeshWgsl).toContain('var pane = GLASS_TINT * shade;');
    expect(sceneryMeshWgsl).toContain('var reflectK = clamp(GLASS_REFLECT_MIN + fresnel, 0.0, 0.95);');
    // `glass-variety` changes the pane and its reflection only behind its own constant.
    expect(sceneryMeshWgsl).toMatch(/if \(GLASS_VARIETY\) \{[\s\S]*?if \(ph < GLASS_BLINDS && !WINDOW_DETAIL\) \{\s*pane = GLASS_BLIND_TINT \* shade;/);
    // `window-detail` changes the pane only behind its own constant; off, frameK and the glow tint are neutral.
    expect(sceneryMeshWgsl).toContain('var frameK = 0.0;');
    expect(sceneryMeshWgsl).toContain('var glowTint = vec3<f32>(1.0);');
    // The dusk glow lights rooms, not whole buildings; off, every pane glows.
    expect(sceneryMeshWgsl).toContain('room = select(0.0, 0.6 + h * 1.6, h < ROOMS_LIT);');
    expect(sceneryMeshWgsl).toContain('lit = lit + warm * glowTint * dusk * 0.55 * room * (1.0 - max(max(frameK, surroundK), select(revealK, 1.0, paneSide)));');
    expect(sceneryMeshWgsl).toContain('if (SCENERY_PBR && !leaf) {');
    // Off, the sun tint is white and the ambient is the fixed midday one.
    expect(sceneryMeshWgsl).toContain('var sunTint = vec3<f32>(1.0);');
    expect(sceneryMeshWgsl).toContain('var ambientLit = ambient;');
  });
});

describe('leaf-card shadows (foliage-cards)', () => {
  it('cuts a card out of the shadow map as the lit pass cuts it out of the frame', () => {
    expect(sceneryMeshDepthWgsl).toMatch(/fn vs_cutout\(/);
    expect(sceneryMeshDepthWgsl).toMatch(/fn fs_cutout\(/);
    expect(sceneryMeshDepthWgsl).toContain('in.uv.z > 5.5 && a * (1.0 + mip * CUTOUT_MIP_SHARPEN) < CUTOUT_CUTOFF');
    // Same cut-off and sharpening as the lit pass.
    expect(sceneryMeshDepthWgsl).toContain('const CUTOUT_CUTOFF: f32 = 0.5;');
    expect(sceneryMeshWgsl).toContain('const LEAF_CARD_CUTOFF: f32 = 0.5;');
    expect(sceneryMeshDepthWgsl).toContain('const CUTOUT_MIP_SHARPEN: f32 = 0.3;');
    expect(sceneryMeshWgsl).toContain('const LEAF_CARD_MIP_SHARPEN: f32 = 0.3;');
  });

  it('builds the cutout pipeline beside the plain one, on the same cascade and mesh layouts', async () => {
    const { createSceneryMeshDepthPipeline } = await import('../sceneryMeshDepth');
    const { makeMockDevice } = await import('../../__tests__/_mockWebGPU');
    const created: GPURenderPipelineDescriptor[] = [];
    const device = makeMockDevice();
    const make = device.createRenderPipeline.bind(device);
    device.createRenderPipeline = (desc: GPURenderPipelineDescriptor) => {
      created.push(desc);
      return make(desc);
    };
    const depth = await createSceneryMeshDepthPipeline(device);
    expect(depth.cutoutPipeline).toBeTruthy();
    expect(depth.textureLayout).toBeTruthy();
    const cutout = created.find((d) => d.label === 'sceneryMeshDepth-cutout');
    expect(cutout?.vertex.entryPoint).toBe('vs_cutout');
    expect(cutout?.fragment?.entryPoint).toBe('fs_cutout');
    // position + (u, v, code), the lit pass's UV layout.
    const buffers = [...(cutout?.vertex.buffers ?? [])];
    expect([...(buffers[1]?.attributes ?? [])][0]?.format).toBe('float32x3');
  });
});

describe('leaf-card alpha-to-coverage (foliage-cards, MSAA)', () => {
  it('turns coverage on for the opaque pipeline only, and only with cards and MSAA', async () => {
    const { setSceneSampleCount } = await import('../../engine/msaa');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    const cards = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'foliage-cards').flags;
    const pipelines = async (graphics: typeof cards | undefined, samples: number) => {
      const { device } = makeDevice();
      setSceneSampleCount(device, samples);
      await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer(), graphics });
      const descs = (device.createRenderPipeline as unknown as { mock: { calls: [GPURenderPipelineDescriptor][] } }).mock.calls.map((c) => c[0]);
      return Object.fromEntries(descs.map((d) => [d.label, d.multisample?.alphaToCoverageEnabled === true]));
    };
    expect(await pipelines(cards, 4)).toMatchObject({ sceneryMesh: true, 'sceneryMesh-translucent': false });
    expect(await pipelines(cards, 1)).toMatchObject({ sceneryMesh: false });
    expect(await pipelines(undefined, 4)).toMatchObject({ sceneryMesh: false });
  });

  it('gives card meshes a depth pre-pass, and a lit pass that tests equal, only without alpha-to-coverage', async () => {
    const { setSceneSampleCount } = await import('../../engine/msaa');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    const cards = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'foliage-cards').flags;
    expect(cardsDepthPrepass(cards, 1)).toBe(true);
    expect(cardsDepthPrepass(cards, 4)).toBe(false);
    expect(cardsDepthPrepass(undefined, 1)).toBe(false);
    const pipelines = async (graphics: typeof cards | undefined, samples: number) => {
      const { device } = makeDevice();
      setSceneSampleCount(device, samples);
      await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer(), graphics });
      const descs = (device.createRenderPipeline as unknown as { mock: { calls: [GPURenderPipelineDescriptor][] } }).mock.calls.map((c) => c[0]);
      return new Map(descs.map((d) => [d.label, d]));
    };
    const on = await pipelines(cards, 1);
    const cutout = on.get('sceneryMesh-cutout');
    const lit = on.get('sceneryMesh-cards-lit');
    expect(cutout?.fragment?.entryPoint).toBe('fs_cutout');
    expect(cutout?.depthStencil).toMatchObject({ depthWriteEnabled: true, depthCompare: 'less' });
    expect(lit?.fragment?.entryPoint).toBe('fs_main');
    expect(lit?.depthStencil).toMatchObject({ depthWriteEnabled: false, depthCompare: 'equal' });
    // One explicit layout for all three: an `auto` pipeline's layouts bind
    // only its own bind groups.
    expect(cutout?.layout).toBe(lit?.layout);
    expect(on.get('sceneryMesh')?.layout).toBe(cutout?.layout);
    expect(cutout?.layout).not.toBe('auto');
    // Created one after another: opaque, the card pair, then the ghost.
    expect([...on.keys()]).toEqual(['sceneryMesh', 'sceneryMesh-cutout', 'sceneryMesh-cards-lit', 'sceneryMesh-translucent']);
    expect((await pipelines(cards, 4)).has('sceneryMesh-cutout')).toBe(false);
    expect((await pipelines(undefined, 1)).has('sceneryMesh-cutout')).toBe(false);
  });

  it('cuts away in the pre-pass exactly what the lit pass discards, on an invariant position', () => {
    expect(sceneryMeshWgsl).toContain('@builtin(position) @invariant clip: vec4<f32>');
    const cutout = sceneryMeshWgsl.slice(sceneryMeshWgsl.indexOf('fn fs_cutout('), sceneryMeshWgsl.indexOf('fn fs_main('));
    expect(cutout).toContain('if (cutAway(in, texelA.a, uvDx, uvDy)) {');
    const cut = sceneryMeshWgsl.slice(sceneryMeshWgsl.indexOf('fn cutAway('), sceneryMeshWgsl.indexOf('fn fs_cutout('));
    // Each discard of fs_main outside alpha-to-coverage has its twin here.
    expect(cut).toContain('!winterCrownKept(in.worldPos, in.worldDist)');
    expect(cut).toContain('if (card && !CARD_A2C) {');
    expect(cut).toContain('alpha * (1.0 + mip * LEAF_CARD_MIP_SHARPEN) < LEAF_CARD_CUTOFF');
    expect(cut).toContain('noise >= revealA || (1.0 - noise) > fadeInA');
    const main = sceneryMeshWgsl.slice(sceneryMeshWgsl.indexOf('fn fs_main('));
    expect(main.match(/discard;/g)).toHaveLength(cut.match(/return true;/g)!.length + 1);
  });

  it('writes a crisp coverage for a card and alpha 1 for everything else', () => {
    // The alpha width is taken with the other derivatives, before any discard.
    const main = sceneryMeshWgsl.indexOf('fn fs_main(');
    const width = sceneryMeshWgsl.indexOf('let cardAlphaWidth = fwidth(texelA.a)');
    expect(width).toBeGreaterThan(main);
    expect(width).toBeLessThan(sceneryMeshWgsl.indexOf('discard;', main));
    expect(sceneryMeshWgsl).toContain('cardCoverage = clamp((cardAlpha - LEAF_CARD_CUTOFF) / max(cardAlphaWidth, 1e-4) + 0.5, 0.0, 1.0);');
    expect(sceneryMeshWgsl).toMatch(/return vec4<f32>\(mix\(col, hazed, inst\.fx\.w\), in\.color\.a \* inst\.fx\.x \* cardCoverage\);/);
  });
});

describe('leaf cards (foliage-cards)', () => {
  it('treats a card (uv.z 6, 7) as a leaf that sways, seasons and samples the atlas', () => {
    expect(sceneryMeshWgsl).toContain('let leafVertex = (in.uv.z > 1.5 && in.uv.z < 3.5) || in.uv.z > 5.5;');
    expect(sceneryMeshWgsl).toContain('let card = in.uv.z > 5.5;');
    expect(sceneryMeshWgsl).toContain('let textured = (in.uv.z > 0.5 && in.uv.z < 1.5) || card;');
    expect(sceneryMeshWgsl).toContain('let leaf = (in.uv.z > 1.5 && in.uv.z < 3.5) || card;');
    expect(sceneryMeshWgsl).toContain('let evergreen = leaf && ((in.uv.z > 2.5 && in.uv.z < 3.5) || in.uv.z > 6.5);');
  });

  it('cuts the card out by its alpha, sharpened by the mip so far crowns keep their coverage', () => {
    expect(sceneryMeshWgsl).toContain('let cardAlpha = texelA.a * (1.0 + mip * LEAF_CARD_MIP_SHARPEN);');
    expect(sceneryMeshWgsl).toContain('} else if (cardAlpha < LEAF_CARD_CUTOFF) {');
    // The derivatives are taken before any discard (uniform control flow).
    const deriv = sceneryMeshWgsl.indexOf('let uvDx = dpdx(in.uv.xy)');
    const firstDiscard = sceneryMeshWgsl.indexOf('discard;');
    expect(deriv).toBeGreaterThan(0);
    expect(deriv).toBeLessThan(firstDiscard);
  });
});

describe('culling by cell (#727)', () => {
  const at = (x: number, z: number) => {
    const m = mat4Identity(mat4());
    m[12] = x;
    m[14] = z;
    return m;
  };
  // A camera at the origin looking down -z, 60° fov, 0.1..2000 m.
  const lookingNorth = () => {
    const vp = mat4();
    const f = 1 / Math.tan(Math.PI / 6);
    // perspective(60°, 1, 0.1, 2000) with view = identity (camera at origin, -z forward)
    vp[0] = f; vp[5] = f; vp[10] = 2000 / (0.1 - 2000); vp[11] = -1; vp[14] = (2000 * 0.1) / (0.1 - 2000);
    return vp;
  };
  const encodeAll = (p: Awaited<ReturnType<typeof createSceneryMeshPass>>) => {
    const parts = makePass();
    p.encode({ encoder: { beginRenderPass: vi.fn(() => parts.pass) }, swapView: {}, depthView: {} } as unknown as Parameters<typeof p.encode>[0]);
    return parts;
  };

  it('draws only the cells in view once the view is set (FR1)', async () => {
    const { device, queue } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register({ ...makeInput({ id: 'tree', maxInstances: 8 }), cullCellMetres: 120 });
    // Two ahead (z < 0), two far behind, given interleaved.
    p.setInstances('tree', [at(0, -50), at(0, 600), at(5, -60), at(5, 700)]);
    // Stored cell by cell: the two ahead are contiguous.
    const written = (queue.writeBuffer as unknown as { mock: { calls: unknown[][] } }).mock.calls.at(-1)![2] as Float32Array;
    const zs = [0, 1, 2, 3].map((k) => written[k * 28 + 14]);
    expect(zs.slice(0, 2).every((z) => z! < 0) || zs.slice(2).every((z) => z! < 0)).toBe(true);
    // No view yet: everything.
    expect(encodeAll(p).drawIndexed.mock.calls.map((c) => c[1])).toEqual([4]);
    p.setView(lookingNorth());
    const { drawIndexed } = encodeAll(p);
    expect(drawIndexed).toHaveBeenCalledTimes(1);
    expect(drawIndexed.mock.calls[0]![1]).toBe(2);
    expect(zs[drawIndexed.mock.calls[0]![4]]).toBeLessThan(0);
    expect(p.stats.instances).toBe(2);
  });

  it('gives the shadow stage only the runs inside a cascade, skipping meshes with none (FR2)', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register({ ...makeInput({ id: 'tree', maxInstances: 8 }), cullCellMetres: 120 });
    p.register(makeInput({ id: 'buoy-ish', maxInstances: 2 }));
    p.setInstances('tree', [at(0, -50), at(0, 600)]);
    p.setInstances('buoy-ish', [at(0, 900)]);
    const seen: [string, number[]][] = [];
    p.forEachShadowCasterIn(lookingNorth(), (m, runs, n) => seen.push([m.id, [...runs.subarray(0, n * 2)]]));
    // The culled tree: one run of one instance; the unculled mesh: whole.
    expect(seen.find(([id]) => id === 'tree')?.[1][1]).toBe(1);
    expect(seen.find(([id]) => id === 'buoy-ish')?.[1]).toEqual([0, 1]);
    // Looking south instead (z mirrored): the tree behind is now in view.
    const south = lookingNorth();
    south[8] = -south[8]!; south[10] = -south[10]!; south[11] = 1;
    const seenSouth: string[] = [];
    p.forEachShadowCasterIn(south, (m) => seenSouth.push(m.id));
    expect(seenSouth).toContain('tree');
  });

  it('hands the shadow stage a leaf-card mesh with its UVs and albedo, to cut the cards out (foliage-cards)', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    // A tree whose crown vertex is a card (uv.z 6), and a plain textured wall (uv.z 1).
    p.register(makeInput({ id: 'card-tree', uvs: new Float32Array([0, 0, 0, 0.5, 0.5, 6, 1, 1, 6]) }));
    p.register(makeInput({ id: 'wall', uvs: new Float32Array([0, 0, 1, 1, 0, 1, 1, 1, 1]) }));
    p.setInstances('card-tree', [at(0, -50)]);
    p.setInstances('wall', [at(0, -60)]);
    const atlas = { label: 'atlas', createView: () => ({}) } as unknown as GPUTexture;
    const brick = { label: 'brick', createView: () => ({}) } as unknown as GPUTexture;
    p.setAlbedo('card-tree', atlas);
    p.setAlbedo('wall', brick);
    const seen = new Map<string, { uv: boolean; cutout: GPUTexture | null }>();
    p.forEachShadowCasterIn(lookingNorth(), (m) => seen.set(m.id, { uv: m.uvBuffer !== null, cutout: m.cutoutTexture }));
    expect(seen.get('card-tree')).toEqual({ uv: true, cutout: atlas });
    // A mesh without cards writes plain depth, whatever its texture.
    expect(seen.get('wall')?.cutout).toBeNull();
  });

  it('casts a card tree plainly until its atlas has loaded (foliage-cards)', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register(makeInput({ id: 'card-tree', uvs: new Float32Array([0, 0, 6, 0.5, 0.5, 6, 1, 1, 6]) }));
    p.setInstances('card-tree', [at(0, -50)]);
    const cutouts: (GPUTexture | null)[] = [];
    p.forEachShadowCasterIn(lookingNorth(), (m) => cutouts.push(m.cutoutTexture));
    expect(cutouts).toEqual([null]);
  });

  it('unregisters a mesh, freeing its buffers and its resident bytes (FR3, FR5)', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register({ ...makeInput({ id: 'tree' }), cullCellMetres: 120 });
    p.register(makeInput({ id: 'post' }));
    p.setInstances('post', [at(0, -10)]);
    encodeAll(p);
    expect(p.stats.residentMeshes).toBe(2);
    const both = p.stats.residentBytes;
    expect(both).toBeGreaterThan(0);
    expect(p.unregister('tree')).toBe(true);
    expect(p.unregister('tree')).toBe(false);
    encodeAll(p);
    expect(p.stats.residentMeshes).toBe(1);
    expect(p.stats.residentBytes).toBe(both / 2);
    expect(p.meshCount).toBe(1);
    // It can come back.
    p.register({ ...makeInput({ id: 'tree' }), cullCellMetres: 120 });
    expect(p.meshCount).toBe(2);
  });

  // #727 FR4 — a model's LOD1 draws the cells beyond 120 m.
  const withLod = () => ({
    ...makeInput({ id: 'tree', maxInstances: 8, indices: new Uint16Array([0, 1, 2, 0, 2, 1]) }),
    cullCellMetres: 120,
    lod1: {
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]),
      indices: new Uint16Array([0, 1, 2]),
    },
  });

  it('draws instances beyond the LOD distance with the LOD1 geometry (FR4)', async () => {
    expect(SCENERY_LOD1_METRES).toBe(120);
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register(withLod());
    p.setInstances('tree', [at(0, -50), at(0, -600)]);
    p.setView(lookingNorth(), [0, 0, 0]);
    const { drawIndexed, setIndexBuffer } = encodeAll(p);
    // (indexCount, instanceCount): LOD0's 6 indices near, LOD1's 3 far.
    expect(drawIndexed.mock.calls.map((c) => [c[0], c[1]]).sort()).toEqual([[3, 1], [6, 1]]);
    const indexBuffers = setIndexBuffer.mock.calls.map((c) => c[0]);
    expect(new Set(indexBuffers).size).toBe(2);
    expect(p.stats.triangles).toBe(2 + 1);
  });

  // `lod-by-size` — a 3 m shrub at 120 m covers what an 18 m oak does at
  // 700: a small model takes its LOD1 nearer, by its own `lod1Metres`.
  it('switches to LOD1 at the model\'s own distance when it gives one', async () => {
    const draws = async (lod1Metres?: number) => {
      const { device } = makeDevice();
      const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
      p.register({ ...withLod(), cullCellMetres: 10, ...(lod1Metres === undefined ? {} : { lod1Metres }) });
      p.setInstances('tree', [at(0, -10), at(0, -60)]);
      p.setView(lookingNorth(), [0, 0, 0]);
      return encodeAll(p).drawIndexed.mock.calls.map((c) => [c[0], c[1]]).sort();
    };
    expect((await draws()).every(([indices]) => indices === 6)).toBe(true);
    expect(await draws(30)).toEqual([[3, 1], [6, 1]]);
  });

  it('draws LOD0 everywhere until it knows where the eye is (FR4)', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register(withLod());
    p.setInstances('tree', [at(0, -50), at(0, -600)]);
    p.setView(lookingNorth());
    expect(encodeAll(p).drawIndexed.mock.calls.map((c) => c[0])).toEqual([6]);
  });

  // #1358 — a 110 m bridge: its radius grows the cell box 55 m towards the
  // eye, so at 150 m it still drew LOD0; an LOD reach of 0 splits at its pivot.
  it('splits a long model at its pivot when it has an LOD reach of 0 (#1358)', async () => {
    const long = (lodReachMetres?: number) => ({
      ...withLod(),
      positions: new Float32Array([-55, 0, 0, 55, 0, 0, 0, 6, 0]),
      ...(lodReachMetres !== undefined ? { lodReachMetres } : {}),
    });
    const drawn = async (lodReachMetres?: number): Promise<number[]> => {
      const { device } = makeDevice();
      const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
      p.register(long(lodReachMetres));
      p.setInstances('tree', [at(0, -150)]);
      p.setView(lookingNorth(), [0, 0, 0]);
      return encodeAll(p).drawIndexed.mock.calls.map((c) => c[0] as number);
    };
    expect(await drawn()).toEqual([6]);
    expect(await drawn(0)).toEqual([3]);
  });

  it('casts the far cells\' shadows from LOD1 too, and frees LOD1 on unregister (FR4)', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register(withLod());
    p.setInstances('tree', [at(0, -50), at(0, -600)]);
    p.setView(lookingNorth(), [0, 0, 0]);
    const seen: [number, number][] = [];
    p.forEachShadowCasterIn(lookingNorth(), (m, runs, n) => {
      for (let r = 0; r < n; r += 1) seen.push([m.indexCount, runs[r * 2 + 1]!]);
    });
    expect(seen.sort()).toEqual([[3, 1], [6, 1]]);
    const created = (device.createBuffer as unknown as { mock: { results: { value: GPUBuffer }[] } }).mock.results.map(
      (r) => r.value,
    );
    expect(p.unregister('tree')).toBe(true);
    const destroyed = created.filter((b) => (b.destroy as unknown as { mock: { calls: unknown[] } }).mock.calls.length > 0);
    // LOD0 and LOD1 each hold positions, normals, colours and indices.
    expect(destroyed.length).toBeGreaterThanOrEqual(8);
  });

  it("casts the HQ cells' shadows from LOD0 when the tier keeps HQ out of the shadow maps", async () => {
    const hq = {
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 2, 0, 0]),
      normals: new Float32Array(15).fill(0),
      indices: new Uint16Array([0, 1, 2, 2, 1, 3, 1, 4, 3]),
    };
    const casters = async (hqCastsShadow: boolean): Promise<number[]> => {
      const { device } = makeDevice();
      const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
      p.register({ ...withLod(), lod0_hq: hq, hqCastsShadow });
      p.setInstances('tree', [at(0, -10), at(0, -600)]);
      p.setView(lookingNorth(), [0, 0, 0]);
      const seen: number[] = [];
      p.forEachShadowCasterIn(lookingNorth(), (m) => seen.push(m.indexCount));
      return seen.sort((a, b) => a - b);
    };
    // HQ has 9 indices, LOD0 6, LOD1 3.
    expect(await casters(true)).toEqual([3, 9]);
    expect(await casters(false)).toEqual([3, 6]);
  });

  it('will not unregister a mesh in an instance group', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.reserveInstanceGroup('scull', 1, 2);
    p.register({ ...makeInput({ id: 'hull' }), instanceGroup: { name: 'scull', index: 0 } });
    expect(p.unregister('hull')).toBe(false);
    expect(p.meshCount).toBe(1);
  });

  // #1184 FR1 — a kit tree's far rung draws past the mesh distance.
  const withFar = (drawMetres = 1500) => ({
    ...withLod(),
    drawDistanceMetres: 400,
    far: {
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]),
      normals: new Float32Array(12).fill(0),
      indices: new Uint16Array([0, 1, 2, 2, 1, 3, 0, 2, 1, 0, 3, 1, 1, 2, 3]),
      startMetres: 320,
      drawMetres,
    },
  });

  it('draws the far rung for trees between the mesh fade and the far distance, and counts them (#1184 FR1)', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register(withFar());
    // Near (LOD0), mid (LOD1), in the cross-fade (LOD1 + far), far only, past the far distance.
    p.setInstances('tree', [at(0, -50), at(0, -200), at(0, -360), at(0, -1200), at(0, -1900)]);
    p.setView(lookingNorth(), [0, 0, 0]);
    const { drawIndexed } = encodeAll(p);
    const byIndexCount = new Map<number, number>();
    for (const c of drawIndexed.mock.calls) byIndexCount.set(c[0] as number, (byIndexCount.get(c[0] as number) ?? 0) + (c[1] as number));
    expect(byIndexCount.get(6)).toBe(1); // LOD0
    expect(byIndexCount.get(3)).toBe(2); // LOD1 out to 400 m
    expect(byIndexCount.get(15)).toBe(2); // far rung: 360 m (cross-fade) and 1 200 m
    expect(p.stats.farInstances).toBe(2);
  });

  // A cell that starts before the far rung's band but reaches into it holds
  // a tree the near rung is dithering out: the far rung draws that cell too,
  // or the tree thins to a screen door (chase-bank-golden, 2026-12-22).
  it('draws the far rung for a cell reaching into its band from nearer (#1184 FR1)', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register(withFar());
    // One 120 m cell: a tree at 300 m (whole) and one at 340 m (fading).
    p.setInstances('tree', [at(0, -300), at(0, -340)]);
    p.setView(lookingNorth(), [0, 0, 0]);
    const { drawIndexed } = encodeAll(p);
    const farDrawn = drawIndexed.mock.calls.filter((c) => c[0] === 15).reduce((n, c) => n + (c[1] as number), 0);
    expect(farDrawn).toBe(2);
  });

  it('casts no shadow from the far rung (#1184 FR1)', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register(withFar());
    p.setInstances('tree', [at(0, -50), at(0, -1200)]);
    p.setView(lookingNorth(), [0, 0, 0]);
    const seen: number[] = [];
    p.forEachShadowCasterIn(lookingNorth(), (m) => seen.push(m.indexCount));
    expect(seen).not.toContain(15);
  });

  it('writes the far rung its own fade-in band, from the mesh fade to the mesh distance (#1184 FR1)', async () => {
    const { device, queue } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register(withFar(2000));
    const params = (queue.writeBuffer as unknown as { mock: { calls: unknown[][] } }).mock.calls
      .map((c) => c[2])
      .filter((d): d is Float32Array => d instanceof Float32Array && d.length === 8);
    const farParams = params.find((d) => d[5] === 320);
    expect(farParams).toBeDefined();
    expect(farParams![6]).toBe(400);
    expect(farParams![3]).toBe(2000);
  });

  it('frees the far rung on unregister and draws none without one (#1184 FR1)', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register(withLod());
    p.setInstances('tree', [at(0, -1200)]);
    p.setView(lookingNorth(), [0, 0, 0]);
    encodeAll(p);
    expect(p.stats.farInstances).toBe(0);
    const before = (device.createBuffer as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
    p.register({ ...withFar(), id: 'oak' });
    const mockOf = device.createBuffer as unknown as { mock: { results: { value: GPUBuffer }[]; calls: [GPUBufferDescriptor][] } };
    const created = mockOf.mock.results.slice(before).map((r) => r.value);
    const labels = mockOf.mock.calls.slice(before).map((c) => c[0].label);
    expect(p.unregister('oak')).toBe(true);
    const destroyed = created.filter((b) => (b.destroy as unknown as { mock: { calls: unknown[] } }).mock.calls.length > 0);
    // Shared fallbacks (zero UVs, unit AO) outlive any one mesh.
    expect(labels.filter((l, i) => l?.startsWith('sceneryMesh:oak') && !destroyed.includes(created[i]!))).toEqual([]);
    expect(labels).toContain('sceneryMesh:oak-far-pos');
  });

  it('frees the UV and AO buffers of every rung on unregister', async () => {
    const { device } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    const rung = {
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]),
      indices: new Uint16Array([0, 1, 2]),
      uvs: new Float32Array([0, 0, 6, 1, 0, 6, 0, 1, 6]),
      ao: new Float32Array([1, 0.5, 0.8]),
    };
    const before = (device.createBuffer as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
    p.register({ ...withFar(), id: 'oak', lod1: rung, lod0_hq: rung, far: { ...withFar().far, uvs: new Float32Array(12).fill(6) } });
    const mockOf = device.createBuffer as unknown as { mock: { results: { value: GPUBuffer }[]; calls: [GPUBufferDescriptor][] } };
    const created = mockOf.mock.results.slice(before).map((r) => r.value);
    const labels = mockOf.mock.calls.slice(before).map((c) => c[0].label);
    expect(labels).toEqual(expect.arrayContaining(['sceneryMesh:oak-lod1-uv', 'sceneryMesh:oak-lod1-ao', 'sceneryMesh:oak-lod0_hq-uv', 'sceneryMesh:oak-lod0_hq-ao']));
    expect(p.unregister('oak')).toBe(true);
    const destroyed = created.filter((b) => (b.destroy as unknown as { mock: { calls: unknown[] } }).mock.calls.length > 0);
    expect(labels.filter((l, i) => l?.startsWith('sceneryMesh:oak') && !destroyed.includes(created[i]!))).toEqual([]);
  });

  // `governor-detail` — the governor draws small ground detail nearer when
  // the GPU is over budget: its mesh to a share of its distance, its far
  // rung taking over from there.
  describe('setDetailDistanceScale (governor-detail)', () => {
    const drawn = (p: Awaited<ReturnType<typeof createSceneryMeshPass>>): Map<number, number> => {
      p.setView(lookingNorth(), [0, 0, 0]);
      const { drawIndexed } = encodeAll(p);
      const by = new Map<number, number>();
      for (const c of drawIndexed.mock.calls) by.set(c[0] as number, (by.get(c[0] as number) ?? 0) + (c[1] as number));
      return by;
    };
    const paramWrites = (queue: GPUQueue): Float32Array[] =>
      (queue.writeBuffer as unknown as { mock: { calls: unknown[][] } }).mock.calls
        .map((c) => c[2])
        .filter((d): d is Float32Array => d instanceof Float32Array && d.length === 8);

    it('draws a detail mesh to the share of its distance, its far rung from there', async () => {
      const { device } = makeDevice();
      const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
      p.register({ ...withFar(), detail: true });
      p.setInstances('tree', [at(0, -150), at(0, -250)]);
      expect(drawn(p).get(15) ?? 0).toBe(0);
      p.setDetailDistanceScale(0.5);
      const shed = drawn(p);
      // 150 m: still the mesh (LOD1); 250 m: past the mesh's 200 m, the far rung's from 160 m.
      expect(shed.get(3)).toBe(1);
      expect(shed.get(15)).toBe(1);
      p.setDetailDistanceScale(1);
      expect(drawn(p).get(15) ?? 0).toBe(0);
    });

    it('moves the mesh fade and the far rung fade-in with it', async () => {
      const { device, queue } = makeDevice();
      const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
      p.register({ ...withFar(2000), detail: true });
      p.setDetailDistanceScale(0.5);
      const writes = paramWrites(queue);
      const near = writes.filter((d) => d[3] === 200);
      const far = writes.filter((d) => d[5] === 160);
      expect(near.length).toBeGreaterThan(0);
      expect(far.length).toBeGreaterThan(0);
      expect(far[far.length - 1]![6]).toBe(200);
      expect(far[far.length - 1]![3]).toBe(2000);
    });

    it('leaves meshes that are not detail alone, and applies the scale to detail registered later', async () => {
      const { device } = makeDevice();
      const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
      p.register(withFar());
      p.setDetailDistanceScale(0.5);
      p.setInstances('tree', [at(0, -250)]);
      expect(drawn(p).get(15) ?? 0).toBe(0);
      p.register({ ...withFar(), id: 'scrub', detail: true });
      p.setInstances('scrub', [at(0, -250)]);
      expect(drawn(p).get(15)).toBe(1);
    });
  });

  it('dithers the far rung in on the pixels its near rung dithered out (#1184 FR1)', () => {
    expect(sceneryMeshWgsl).toContain('let fadeIn = meshParams.motion.yz;');
    expect(sceneryMeshWgsl).toContain('if (noise >= revealA || (1.0 - noise) > fadeInA) {');
  });
});

describe('kit textures (#846 FR5)', () => {
  it('binds a shared white albedo and a zero UV stream for a flat-colour mesh', async () => {
    const { device, bindGroups } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    p.register(makeInput({ id: 'shed' }));
    const entries = (bindGroups.at(-1) as GPUBindGroupDescriptor).entries as GPUBindGroupEntry[];
    expect(entries.map((e) => e.binding).sort()).toEqual([1, 2, 3, 4]);
    p.setInstances('shed', [mat4Identity(mat4())]);
    const { pass, setVertexBuffer } = makePass();
    const encoder = { beginRenderPass: vi.fn(() => pass) } as unknown as GPUCommandEncoder;
    p.encode({ encoder, swapView: {} as GPUTextureView, depthView: {} as GPUTextureView } as never);
    expect(setVertexBuffer.mock.calls.some((c) => c[0] === 3)).toBe(true);
  });

  it('uploads the UVs of a textured mesh and rebinds when its albedo arrives', async () => {
    const { device, bindGroups } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    const uvs = new Float32Array([0, 0, 1, 1, 0, 1, 0, 1, 1]);
    p.register(makeInput({ id: 'house', uvs }));
    const uvBuffer = (device.createBuffer as unknown as { mock: { calls: [GPUBufferDescriptor][] } }).mock.calls.find((c) => c[0].label === 'sceneryMesh:house-uv');
    expect(uvBuffer).toBeDefined();
    const before = bindGroups.length;
    const createView = vi.fn(() => ({ label: 'brick' }));
    const brick = { createView } as unknown as GPUTexture;
    p.setAlbedo('house', brick);
    expect(bindGroups.length - before).toBe(2); // opaque + translucent
    const entries = (bindGroups.at(-1) as GPUBindGroupDescriptor).entries as GPUBindGroupEntry[];
    expect(entries.find((e) => e.binding === 3)?.resource).toEqual({ label: 'brick' });
    // The same texture again changes nothing.
    p.setAlbedo('house', brick);
    expect(createView).toHaveBeenCalledTimes(1);
  });

  it('samples the albedo where the vertex asks and keeps the flat colour elsewhere', () => {
    expect(sceneryMeshWgsl).toContain('@group(1) @binding(3) var albedoTex: texture_2d<f32>;');
    expect(sceneryMeshWgsl).toContain('select(vec3<f32>(1.0), texel, textured)');
  });
});

describe('kit trees (#847 FR3, FR4, FR5, FR10)', () => {
  it('draws the season it was made with and switches it live', async () => {
    const { device, queue } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer(), season: 2 });
    const writes = (queue.writeBuffer as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    // #1040 FR1 — the pass rewrites one (season, 0, aoStrength, 0)
    // array in place; aoStrength is `AO_STRENGTH_DEFAULT` (0.75) at
    // construction, and setSeason only rewrites the first slot. #1146 FR1:
    // w is the wind strength, Flat's breeze (0.25) until told otherwise.
    const first = writes.find((c) => Array.from(c[2] as Float32Array).join() === '2,0,0.75,0.25')![2];
    const count = () => writes.filter((c) => c[2] === first).length;
    expect(count()).toBe(1);
    p.setSeason(3);
    p.setSeason(3);
    expect(count()).toBe(2);
    expect(Array.from(first as Float32Array)).toEqual([3, 0, 0.75, 0.25]);
  });

  it('packs ground-climate\'s dryness into the season\'s fraction, which setSeason keeps', async () => {
    // vegetation.x = season + dryness × 0.4: every reader rounds the season
    // with u32(x + 0.5), so a fraction under 0.5 never moves it.
    const { device, queue } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer(), season: 1, dryness: 0.5 });
    const writes = (queue.writeBuffer as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    const veg = writes.find((c) => (c[2] as Float32Array).length === 4 && Math.floor((c[2] as Float32Array)[0]!) === 1)![2] as Float32Array;
    expect(veg[0]).toBeCloseTo(1.2, 5);
    p.setSeason(3);
    expect(veg[0]).toBeCloseTo(3.2, 5);
    const wgsl = sceneryMeshWgsl;
    expect(wgsl).toContain('let kitDryness = fract(vegetation.x) / 0.4;');
    const { sceneryFeatureWgsl } = await import('../sceneryMesh');
    expect(sceneryFeatureWgsl(undefined)).toContain('const GROUND_CLIMATE: bool = false;\n');
  });

  // `kit-ground-season` — the kit's grass (margins, berms, tufts) turns with
  // the season as the bank's ground does, rather than staying summer-green
  // beside a winter-grey bank.
  it('kit-ground-season: the kit grass takes the bank\'s seasonal ground tint', async () => {
    const { sceneryFeatureWgsl } = await import('../sceneryMesh');
    expect(sceneryFeatureWgsl(undefined)).toContain('const KIT_GROUND_SEASON: bool = false;\n');
    expect(sceneryFeatureWgsl({ 'kit-ground-season': true } as never)).toContain('const KIT_GROUND_SEASON: bool = true;\n');
    const at = sceneryMeshWgsl.indexOf('if (KIT_GROUND_SEASON && kitGround && in.uv.z < 1.5 && isKitGrass(albedo)) {');
    expect(at).toBeGreaterThan(sceneryMeshWgsl.indexOf('let kitDryness = fract(vegetation.x) / 0.4;'));
    expect(sceneryMeshWgsl.indexOf('albedo = seasonalGround(albedo, season);', at)).toBeGreaterThan(at);
    expect(sceneryMeshWgsl.indexOf('let season = u32(vegetation.x + 0.5);')).toBeLessThan(at);
  });

  // `winter-bare` — a deciduous crown near the camera keeps fewer of its
  // leaf cells in winter, darkened to twigs: the branches show through
  // instead of a full crown of dry tan cards.
  it('winter-bare: both winter cuts go through the barer test, and the kept cells darken', async () => {
    const { sceneryFeatureWgsl } = await import('../sceneryMesh');
    expect(sceneryFeatureWgsl(undefined)).toContain('const WINTER_BARE: bool = false;\n');
    expect(sceneryFeatureWgsl({ 'winter-bare': true } as never)).toContain('const WINTER_BARE: bool = true;\n');
    expect(sceneryMeshWgsl).not.toContain('!winterLeafKept(in.worldPos, in.worldDist)');
    expect(sceneryMeshWgsl.split('!winterCrownKept(in.worldPos, in.worldDist)').length - 1).toBe(2);
    expect(sceneryMeshWgsl).toContain('fn winterCrownKept(p: vec3<f32>, dist: f32) -> bool {');
    expect(sceneryMeshWgsl).toContain('if (WINTER_BARE && season == 3u && !evergreen) { albedo = albedo * WINTER_TWIG_SHADE; }');
  });

  it('carries the water state\'s wind strength in vegetation.w (#1146 FR1)', async () => {
    const { device, queue } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer(), season: 1 });
    const writes = (queue.writeBuffer as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    const veg = writes.find((c) => Array.from(c[2] as Float32Array).join() === '1,0,0.75,0.25')![2] as Float32Array;
    expect(p.windStrength).toBe(0.25);
    p.setWindStrength(1);
    p.setWindStrength(1);
    expect(writes.filter((c) => c[2] === veg).length).toBe(2);
    expect(veg[3]).toBe(1);
    p.setWindStrength(7);
    expect(p.windStrength).toBe(1);
    p.setWindStrength(-1);
    expect(p.windStrength).toBe(0);
  });

  it('sways leaf vertices, reeds and flags in the vertex stage (#1146 FR1)', () => {
    expect(sceneryMeshWgsl).toContain('scenerySway(meshParams.motion.x, vegetation.w, frame.time, rest.xyz, foot, leafVertex, seed)');
  });

  it('registers each mesh with the sway kind its kit id implies (#1146 FR1)', async () => {
    const { device, queue } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    const motionFor = (id: string): number => {
      const calls = (queue.writeBuffer as unknown as { mock: { calls: [GPUBuffer, number, Float32Array][] } }).mock.calls;
      const before = calls.length;
      p.register(makeInput({ id }));
      const params = calls.slice(before).find(([, , d]) => d instanceof Float32Array && d.length === 8);
      return params![2][4]!;
    };
    expect(motionFor('e11-reed-bed-clump')).toBe(2);
    expect(motionFor('a12-regatta-flagpole')).toBe(3);
    expect(motionFor('e04-english-oak')).toBe(1);
  });

  it('marks what moves, so no green shirt, deck or rigger is taken for grass', async () => {
    const { device, queue } = makeDevice();
    const p = await createSceneryMeshPass({ device, format: 'bgra8unorm', frameUniforms: makeBuffer() });
    const movesFor = (dynamic: boolean): number => {
      const calls = (queue.writeBuffer as unknown as { mock: { calls: [GPUBuffer, number, Float32Array][] } }).mock.calls;
      const before = calls.length;
      p.register({ ...makeInput({ id: `m-${dynamic}` }), dynamic });
      return calls.slice(before).find(([, , d]) => d instanceof Float32Array && d.length === 8)![2][7]!;
    };
    expect([movesFor(true), movesFor(false)]).toEqual([1, 0]);
    expect(sceneryMeshWgsl).toContain('let kitGround = meshParams.motion.w < 0.5 && !leaf && paint.x < 0.5 && paint.w < 0.5;');
    // Every place that asks for grass asks for ground first.
    const asks = sceneryMeshWgsl.split('\n').filter((l) => l.includes('isKitGrass(albedo)'));
    expect(asks).toHaveLength(4);
    for (const line of asks) expect(line).toContain('kitGround && ');
  });

  it('jitters, seasons, cools and rims the leaves the decoder flagged', () => {
    expect(sceneryMeshWgsl).toContain('seasonalCrown(jitterCrown(crownBase, in.treeSeed), season, in.treeSeed, evergreen)');
    expect(sceneryMeshWgsl).toContain('shadeCrown(lit, 1.0 - halfLambert * mix(1.0, sunLit, FOLIAGE_SHADOW_STRENGTH))');
    expect(sceneryMeshWgsl).toContain('rimLight(abs(rimNDotV))');
  });
});

describe('kit window detection', () => {
  // The GLB carries the palette's sRGB hex as a linear baseColorFactor,
  // and the loader hands it to the shader unchanged.
  const linear = (hex: string): [number, number, number] => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const l = c.map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    return [l[0]!, l[1]!, l[2]!];
  };
  const palette = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '../../../../../scripts/scenery_kit/palette.py'),
    'utf8',
  );
  const colours = [...palette.matchAll(/(\w+)\s*=\s*"(#[0-9A-Fa-f]{6})"/g)].map((m) => [m[1]!, m[2]!] as const);

  it('finds the sentinel glass, which the old sRGB threshold (b > 0.5) never did', () => {
    const glaze = linear('#2048A8');
    expect(isKitWindowColour(...glaze)).toBe(true);
    expect(glaze[2] > 0.5).toBe(false);
  });

  it('finds no other colour in the kit palette', () => {
    expect(colours.length).toBeGreaterThan(50);
    const hits = colours.filter(([, hex]) => isKitWindowColour(...linear(hex))).map(([name]) => name);
    expect(hits).toEqual(['OSM_COM_GLAZE']);
  });

  it('is the predicate the shader uses', () => {
    expect(sceneryMeshWgsl).toContain(
      // (`ground-shops` turns a shop storey's kit glass into its shopfront.)
      'let isWindow = in.color.b > WINDOW_MIN_B && in.color.b > in.color.g * WINDOW_B_OVER_G && in.color.b > in.color.r * WINDOW_B_OVER_R && !shopGlass;',
    );
    expect(sceneryMeshWgsl).toContain('const WINDOW_MIN_B = 0.3;');
    expect(sceneryMeshWgsl).toContain('const WINDOW_B_OVER_G = 4.5;');
    expect(sceneryMeshWgsl).toContain('const WINDOW_B_OVER_R = 10.0;');
  });
});

describe('kit grass (bank-detail on kit ground)', () => {
  it('mottles only plain green kit ground: not leaves, textures, buildings or blades', () => {
    const at = sceneryMeshWgsl.indexOf('if (KIT_GRASS');
    expect(at).toBeGreaterThan(0);
    const guard = sceneryMeshWgsl.slice(at, sceneryMeshWgsl.indexOf('{', at));
    for (const term of ['kitGround', '!textured', 'in.uv.z < 0.5', 'isKitGrass(albedo)']) expect(guard).toContain(term);
    expect(sceneryMeshWgsl).toContain('albedo = kitGrassDetail(albedo, in.worldPos, normalize(in.worldNormal), in.worldDist);');
  });

  it('matches the bank: the same dry tint, dry share and saturation as bank-detail', async () => {
    const { KIT_GRASS_WGSL } = await import('../../engine/shaderSnippets');
    const bank = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../bank.wgsl'), 'utf8');
    const value = (src: string, name: string): string => src.match(new RegExp(`const ${name}[^=]*= ([^;]+);`))?.[1] ?? 'missing';
    expect(value(KIT_GRASS_WGSL, 'KIT_GRASS_DRY_TINT')).toBe(value(bank, 'BANK_DRY_TINT'));
    expect(value(KIT_GRASS_WGSL, 'KIT_GRASS_DRY_SHARE')).toBe(value(bank, 'BANK_DRY_SHARE'));
    expect(value(KIT_GRASS_WGSL, 'KIT_GRASS_SATURATION')).toBe(value(bank, 'BANK_SATURATION'));
  });

  it('parses with the scenery shader, and is linked into it', async () => {
    const { KIT_GRASS_WGSL } = await import('../../engine/shaderSnippets');
    expect(() => new WgslReflect(KIT_GRASS_WGSL)).not.toThrow();
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../sceneryMesh.ts'), 'utf8');
    expect(src).toContain('KIT_GRASS_WGSL');
  });
});

describe('gelcoat hull (scenery-pbr)', () => {
  it('gives a gloss vertex (uv.z < 0) a sharp highlight and a Fresnel reflection, behind SCENERY_PBR', () => {
    expect(sceneryMeshWgsl).toContain('let gloss = in.uv.z < -0.5 && in.uv.z > -2.5;');
    expect(sceneryMeshWgsl).toMatch(/let rough = select\(.*0\.08, isWindow && !paneSide && max\(max\(frameK, surroundK\), revealK\) < 0\.5\), GLOSS_ROUGHNESS, gloss\);/);
    const at = sceneryMeshWgsl.indexOf('if (SCENERY_PBR && gloss)');
    expect(at).toBeGreaterThan(0);
    expect(sceneryMeshWgsl.slice(at, at + 600)).toContain('skyColourToward(r)');
  });
});

describe('canopy-depth', () => {
  it('compiles the switch from the flag', async () => {
    const { sceneryFeatureWgsl } = await import('../sceneryMesh');
    expect(sceneryFeatureWgsl({ 'canopy-depth': true } as never)).toContain('const CANOPY_DEPTH: bool = true;\n');
  });

  it('steepens the baked AO of leaves only, before its strength mix', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const wgsl = readFileSync(join(__dirname, '..', 'sceneryMesh.wgsl'), 'utf8');
    expect(wgsl).toContain('let aoBaked = select(aoRaw, aoRaw * aoRaw, CANOPY_DEPTH && leaf);');
    expect(wgsl).toContain('let aoMul = mix(1.0, aoBaked, clamp(vegetation.z, 0.0, 1.0));');
  });
});

describe('card-shade', () => {
  it('clamps the crown colour, then lays the card over it, so the painted light and dark survive', () => {
    const from = sceneryMeshWgsl.indexOf('let crownBase = select(albedo, in.color.rgb, CARD_SHADE && card);');
    const clamp = sceneryMeshWgsl.indexOf('seasonalCrown(jitterCrown(crownBase, in.treeSeed)');
    const card = sceneryMeshWgsl.indexOf('if (CARD_SHADE && card) { albedo = albedo * texel * CARD_SHADE_GAIN; }');
    expect(from).toBeGreaterThan(0);
    expect(clamp).toBeGreaterThan(from);
    expect(card).toBeGreaterThan(clamp);
  });
});

describe('card-edge', () => {
  it('cuts an edge-on card alike in the depth pre-pass and the lit pass, and only under the flag', () => {
    const calls = sceneryMeshWgsl.match(/cardEdgeOn\(/g) ?? [];
    expect(calls).toHaveLength(3); // the function, the shared cut, the lit pass
    expect(sceneryMeshWgsl).toContain('if (!CARD_EDGE) { return false; }');
    // Reeds and grass (evergreen cards) stand upright: they keep every blade.
    expect(sceneryMeshWgsl.match(/!evergreen && cardEdgeOn\(/g)).toHaveLength(2);
  });

  it('starts well past a card facing the eye', () => {
    // A card turned by an angle: its texels stretch by 1 / cos, so the ratio is cos + 1 / cos.
    const stretch = (degrees: number) => Math.cos((degrees * Math.PI) / 180) + 1 / Math.cos((degrees * Math.PI) / 180);
    const from = Number(/CARD_EDGE_FROM: f32 = ([\d.]+)/.exec(sceneryMeshWgsl)![1]);
    const to = Number(/CARD_EDGE_TO: f32 = ([\d.]+)/.exec(sceneryMeshWgsl)![1]);
    expect(stretch(75)).toBeLessThan(from);
    expect(stretch(87)).toBeGreaterThan(to);
  });
});

describe('eave-shade in the scenery shader', () => {
  it('takes the eave\'s shadow from the sun on a marked wall, behind its constant', () => {
    expect(sceneryMeshWgsl).toContain('var eaveSun = 1.0;');
    expect(sceneryMeshWgsl).toContain('if (EAVE_SHADE) {');
    expect(sceneryMeshWgsl).toContain('eaveSun = 1.0 - eaveSunShadow(mD, mFp, eaveOverhang(bSeed, roofCode > 0u), esSun.y, dot(esSun.xz, esN));');
  });
});

describe('roof-eaves in the scenery shader', () => {
  it('darkens a marked slope along its eave line, behind its constant', () => {
    expect(sceneryMeshWgsl).toContain('if (ROOF_EAVES && paint.x < 0.5 && in.uv.z < 0.5 && abs(in.uv.x - ROOF_EAVE_MARK) < 0.5) {');
    expect(sceneryMeshWgsl).toContain('albedo = albedo * roofEave(reH, max(length(dWx), length(dWy)));');
  });
});

describe('window-reveals in the scenery shader', () => {
  it('paints the reveal round the glass in the building\'s stone, the frame inside it, behind its constant', () => {
    expect(sceneryMeshWgsl).toContain('let rv = revealBand(fx, fy, fW, fH, fp, dot(normalize(frame.sunDir), tu / W));');
    expect(sceneryMeshWgsl).toContain('lit = mix(lit, surroundStone(bSeed) * shade * revealSide, revealK);');
  });

  it('draws the side of a pane\'s proud glass block as the reveal, not as a dark bar of glass', () => {
    expect(sceneryMeshWgsl).toContain('paneSide = WINDOW_REVEALS && !curtain && min(W, H) <= 0.25 && max(W, H) < 30.0;');
    expect(sceneryMeshWgsl).toContain('lit = surroundStone(bSeed) * shade * REVEAL_PANE_SIDE;');
  });
});
