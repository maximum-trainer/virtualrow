import { describe, expect, it, vi } from 'vitest';
import { createBankTerrain, visibleTiles } from '../bankTerrain';
import { mat4, mat4LookAt, mat4Multiply, mat4Perspective } from '../../math/mat4';
import { vec3 } from '../../math/vec3';
import { buildBankStrips, BANK_COLUMNS, BANK_LIFT_METRES } from '../../plan/bankStrip';
import { WATER_SURFACE_Y } from '../../plan/waterStrip';
import { RouteCurve } from '../../math/curve';

const tile = (x: number, z: number, first: number) => ({ minX: x, maxX: x + 100, minZ: z, maxZ: z + 100, minY: 0, maxY: 30, first, count: 6 });

describe('visibleTiles', () => {
  it('draws what is ahead, nearest first, and nothing behind or lost in the haze', () => {
    const view = mat4LookAt(mat4(), vec3(0, 5, 0), vec3(0, 5, -10), vec3(0, 1, 0));
    const proj = mat4Perspective(mat4(), 1, 16 / 9, 0.1, 5000);
    const frame = { viewProj: mat4Multiply(mat4(), proj, view), camPos: new Float32Array([0, 5, 0]) };
    const tiles = [tile(-50, -900, 0), tile(-50, -300, 6), tile(-50, 500, 12), tile(-50, -3000, 18)];
    expect(visibleTiles(tiles, frame, 1700).map((t) => t.first)).toEqual([6, 0]);
    expect(visibleTiles(tiles, frame, 5000).map((t) => t.first)).toEqual([6, 0, 18]);
  });
});

describe('createBankTerrain', () => {
  it('draws the same tiles in its own pass and in one with another pipeline', async () => {
    Object.assign(globalThis, { GPUBufferUsage: { VERTEX: 32, INDEX: 16, COPY_DST: 8 } });
    const pipelines: GPURenderPipelineDescriptor[] = [];
    const device = {
      createRenderPipelineAsync: async (made: GPURenderPipelineDescriptor) => {
        pipelines.push(made);
        return { getBindGroupLayout: () => ({}) };
      },
      createBuffer: () => ({ destroy: vi.fn() }),
      createBindGroup: () => ({}),
      queue: { writeBuffer: vi.fn() },
    } as unknown as GPUDevice;
    const tiles = [tile(-50, -300, 6), tile(-50, 500, 12)];
    const mesh = { reachM: 1700, treelineY: 800, positions: new Float32Array(9), normals: new Float32Array(9), indices: new Uint32Array(3), tiles, heightAt: () => null };
    const roads = { label: 'roads' } as unknown as GPUBindGroup;
    const terrain = await createBankTerrain({ device, module: {} as GPUShaderModule, format: 'rgba16float', mesh, frameEntries: [], shadowEntries: [], grassEntries: () => [], patchGroup: () => roads });
    const pass = () => ({ setPipeline: vi.fn(), setBindGroup: vi.fn(), setVertexBuffer: vi.fn(), setIndexBuffer: vi.fn(), drawIndexed: vi.fn() });
    const view = mat4LookAt(mat4(), vec3(0, 5, 0), vec3(0, 5, -10), vec3(0, 1, 0));
    const frame = { viewProj: mat4Multiply(mat4(), mat4Perspective(mat4(), 1, 16 / 9, 0.1, 5000), view), camPos: new Float32Array([0, 5, 0]) };
    const [own, other] = [pass(), pass()];
    expect(terrain.treelineY).toBe(800);
    // The strips' own ground is compiled out of its shader.
    expect(pipelines.map((p) => p.fragment?.constants)).toEqual([{ TERRAIN: 1 }]);
    terrain.draw(own as unknown as GPURenderPassEncoder, frame);
    terrain.drawTiles(other as unknown as GPURenderPassEncoder, frame);
    expect(own.drawIndexed.mock.calls).toEqual([[6, 1, 6]]);
    // Only its own pass counts towards the frame's budget.
    expect(terrain.drawn).toEqual({ draws: 1, triangles: 2 });
    expect(other.drawIndexed.mock.calls).toEqual([[6, 1, 6]]);
    expect(own.setPipeline).toHaveBeenCalledTimes(1);
    // The roads laid on the strips go on over the land.
    expect(own.setBindGroup).toHaveBeenCalledWith(3, roads);
    expect(other.setPipeline).not.toHaveBeenCalled();
  });
});

describe('the bank strip where terrain lies beyond it', () => {
  const curve = new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -400)], false);
  it('takes the terrain height at its outer edge only, and keeps its own where there is none', () => {
    const plain = buildBankStrips({ curve });
    const joined = buildBankStrips({ curve, outerHeightAt: (x) => (x > 0 ? 7 : null) });
    const last = BANK_COLUMNS.length - 1;
    for (let v = 0; v < plain.positions.length / 3; v += 1) {
      const outer = v % BANK_COLUMNS.length === last && joined.positions[v * 3]! > 0;
      expect(joined.positions[v * 3 + 1]).toBeCloseTo(outer ? 7 : WATER_SURFACE_Y + BANK_LIFT_METRES);
    }
  });
});
