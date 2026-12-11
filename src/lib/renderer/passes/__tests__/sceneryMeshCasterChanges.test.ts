// #1149 — a static caster change is scoped in space, so the static shadow
// cache (#1187 FR3) can keep a cascade the change cannot reach. On the laptop
// a kit mesh registering ~500 m ahead redrew the whole static cascade
// (2 -> 90 shadow draws) in the same frame: 120-170 ms spikes at 4x.

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSceneryMeshPass, type SceneryMeshPass } from '../sceneryMesh';

beforeAll(() => {
  (globalThis as unknown as { GPUBufferUsage: Record<string, number> }).GPUBufferUsage = {
    VERTEX: 32, INDEX: 16, STORAGE: 128, UNIFORM: 64, COPY_DST: 8,
  };
  (globalThis as unknown as { GPUTextureUsage: Record<string, number> }).GPUTextureUsage ??= {
    COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16,
  };
});

const makeFakeDevice = (): GPUDevice =>
  ({
    createShaderModule: vi.fn(() => ({})),
    createRenderPipeline: vi.fn(() => ({ getBindGroupLayout: vi.fn(() => ({})) })),
    createBuffer: vi.fn((desc?: { label?: string }) => ({ label: desc?.label, size: 0, usage: 0, destroy: vi.fn() })),
    createTexture: vi.fn(() => ({ createView: vi.fn(() => ({})), destroy: vi.fn() })),
    createSampler: vi.fn(() => ({})),
    createBindGroup: vi.fn(() => ({})),
    queue: { writeBuffer: vi.fn() },
  }) as unknown as GPUDevice;

const at = (x: number, y: number, z: number, scale = 1): Float32Array => {
  const m = new Float32Array(16);
  m[0] = scale; m[5] = scale; m[10] = scale; m[15] = 1;
  m[12] = x; m[13] = y; m[14] = z;
  return m;
};

const registerMesh = (pass: SceneryMeshPass, id: string, extra: { dynamic?: boolean; castsShadow?: boolean } = {}): void => {
  // A 2 m triangle: radius ~1 m about the origin.
  pass.register({
    id,
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]),
    indices: new Uint16Array([0, 1, 2]),
    baseColor: [1, 1, 1, 1],
    maxInstances: 4,
    ...extra,
  });
};

const boxesSince = (pass: SceneryMeshPass, version: number): (number[] | null)[] => {
  const seen: (number[] | null)[] = [];
  pass.staticCastersChangedSince(version, (box) => {
    seen.push(box ? Array.from(box) : null);
    return false;
  });
  return seen;
};

describe('static caster changes carry where they happened (#1149)', () => {
  let pass: SceneryMeshPass;
  beforeEach(async () => {
    pass = await createSceneryMeshPass({ device: makeFakeDevice(), format: 'rgba8unorm', frameUniforms: {} as GPUBuffer });
  });

  it('registering a mesh with no instances yet changes no shadow', () => {
    const v = pass.staticCasterVersion;
    registerMesh(pass, 'tree');
    expect(pass.staticCasterVersion).toBe(v);
    expect(pass.staticCastersChangedSince(v, () => true)).toBe(false);
  });

  it('new instances report a box around them, padded by the mesh radius times scale', () => {
    registerMesh(pass, 'tree');
    const v = pass.staticCasterVersion;
    pass.setInstances('tree', [at(500, 0, 10), at(520, 2, -10, 3)]);
    expect(pass.staticCasterVersion).toBeGreaterThan(v);
    const [box] = boxesSince(pass, v);
    expect(box).not.toBeNull();
    const [minX, minY, minZ, maxX, maxY, maxZ] = box!;
    expect(minX).toBeLessThanOrEqual(500 - 1);
    expect(maxX).toBeGreaterThanOrEqual(520 + 3);
    expect(minY).toBeLessThanOrEqual(0 - 1);
    expect(maxY).toBeGreaterThanOrEqual(2 + 3);
    expect(minZ).toBeLessThanOrEqual(-10 - 3);
    expect(maxZ).toBeGreaterThanOrEqual(10 + 1);
    expect(maxX).toBeLessThan(530);
    expect(minX).toBeGreaterThan(490);
  });

  it('moving instances reports both where they were and where they are', () => {
    registerMesh(pass, 'tree');
    pass.setInstances('tree', [at(500, 0, 0)]);
    const v = pass.staticCasterVersion;
    pass.setInstances('tree', [at(-300, 0, 0)]);
    const boxes = boxesSince(pass, v);
    expect(boxes).toHaveLength(1);
    const [minX, , , maxX] = boxes[0]!;
    expect(minX).toBeLessThanOrEqual(-301);
    expect(maxX).toBeGreaterThanOrEqual(501);
  });

  it('dropping a mesh reports where its instances were', () => {
    registerMesh(pass, 'tree');
    pass.setInstances('tree', [at(40, 0, 40)]);
    const v = pass.staticCasterVersion;
    pass.unregister('tree');
    const [box] = boxesSince(pass, v);
    expect(box![0]).toBeLessThanOrEqual(39);
    expect(box![3]).toBeGreaterThanOrEqual(41);
  });

  it('dynamic and non-casting meshes never touch the static cache', () => {
    registerMesh(pass, 'boat', { dynamic: true });
    registerMesh(pass, 'buoy', { castsShadow: false });
    const v = pass.staticCasterVersion;
    pass.setInstances('boat', [at(0, 0, 0)]);
    pass.setInstances('buoy', [at(0, 0, 0)]);
    expect(pass.staticCasterVersion).toBe(v);
  });

  it('only changes after the given version are visited, and a too-old version counts as changed', () => {
    registerMesh(pass, 'tree');
    pass.setInstances('tree', [at(0, 0, 0)]);
    const v = pass.staticCasterVersion;
    expect(boxesSince(pass, v)).toEqual([]);
    for (let i = 0; i < 200; i += 1) pass.setInstances('tree', [at(1000 + i, 0, 0)]);
    // Long gone from the history: unknown, so the cache must redraw.
    expect(pass.staticCastersChangedSince(v, () => false)).toBe(true);
    // Recent ones are still scoped.
    expect(pass.staticCastersChangedSince(pass.staticCasterVersion - 1, () => false)).toBe(false);
  });

  describe('a mesh getting its first casters is an add the cache can draw on top (#1149)', () => {
    it('names the meshes whose first instances arrived since the version', () => {
      registerMesh(pass, 'tree');
      registerMesh(pass, 'barn');
      const v = pass.staticCasterVersion;
      pass.setInstances('tree', [at(10, 0, 0)]);
      pass.setInstances('barn', [at(20, 0, 0)]);
      expect(pass.staticCasterAddsSince(v, () => true)).toEqual(['tree', 'barn']);
    });

    it('is empty when nothing changed and skips adds the cascade cannot reach', () => {
      registerMesh(pass, 'tree');
      const v = pass.staticCasterVersion;
      expect(pass.staticCasterAddsSince(v, () => true)).toEqual([]);
      pass.setInstances('tree', [at(900, 0, 0)]);
      expect(pass.staticCasterAddsSince(v, () => false)).toEqual([]);
    });

    it('moving or dropping casters it can reach needs a redraw (null)', () => {
      registerMesh(pass, 'tree');
      pass.setInstances('tree', [at(0, 0, 0)]);
      const v = pass.staticCasterVersion;
      pass.setInstances('tree', [at(5, 0, 0)]);
      expect(pass.staticCasterAddsSince(v, () => true)).toBeNull();
      const w = pass.staticCasterVersion;
      pass.unregister('tree');
      expect(pass.staticCasterAddsSince(w, () => true)).toBeNull();
    });

    it('an add followed by a move of the same mesh is no longer a pure add', () => {
      registerMesh(pass, 'tree');
      const v = pass.staticCasterVersion;
      pass.setInstances('tree', [at(0, 0, 0)]);
      pass.setInstances('tree', [at(3, 0, 0)]);
      expect(pass.staticCasterAddsSince(v, () => true)).toBeNull();
    });

    it('a version older than the kept history needs a redraw', () => {
      registerMesh(pass, 'tree');
      const v = pass.staticCasterVersion;
      pass.setInstances('tree', [at(0, 0, 0)]);
      for (let i = 0; i < 200; i += 1) pass.setInstances('tree', [at(1000 + i, 0, 0)]);
      expect(pass.staticCasterAddsSince(v, () => false)).toBeNull();
    });

    it('forEachShadowCasterIn can be limited to named meshes', () => {
      registerMesh(pass, 'tree');
      registerMesh(pass, 'barn');
      pass.setInstances('tree', [at(0, 0, 0)]);
      pass.setInstances('barn', [at(0, 0, 0)]);
      // An identity projection keeps everything inside [-1, 1].
      const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
      const all: string[] = [];
      pass.forEachShadowCasterIn(identity, (m) => all.push(m.id), 'static');
      expect(all.sort()).toEqual(['barn', 'tree']);
      const some: string[] = [];
      pass.forEachShadowCasterIn(identity, (m) => some.push(m.id), 'static', new Set(['barn']));
      expect(some).toEqual(['barn']);
    });
  });
});
