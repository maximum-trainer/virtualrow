/**
 * #1183 FR1 / FR3 — the bank's shadow caster (`bankDepth`) wraps the same
 * basin land ring as the lit bank, sized from the river's own width at each
 * end, so no shadow falls on basin water from land that is not drawn.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createBankDepthPipeline } from '../bankDepth';
import { buildBankStrips } from '../../plan/bankStrip';
import { basinsForCurve } from '../../plan/basinFootprint';
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';
import type { WaterEdges } from '../../plan/waterStrip';

beforeAll(() => {
  const g = globalThis as unknown as Record<string, Record<string, number>>;
  g['GPUBufferUsage'] = { VERTEX: 32, INDEX: 16, UNIFORM: 64, COPY_DST: 8 };
  g['GPUShaderStage'] = { VERTEX: 1, FRAGMENT: 2 };
});

const makeDevice = () => {
  const writes = new Map<string, ArrayBufferView>();
  const device = {
    createShaderModule: vi.fn(() => ({})),
    createBindGroupLayout: vi.fn(() => ({})),
    createPipelineLayout: vi.fn(() => ({})),
    createRenderPipeline: vi.fn(() => ({})),
    createBuffer: vi.fn((d: { label: string; size: number }) => ({ label: d.label, size: d.size, destroy: vi.fn() })),
    queue: {
      writeBuffer: vi.fn((b: { label: string }, _o: number, data: ArrayBufferView) => { writes.set(b.label, data); }),
    },
  };
  return { device: device as unknown as GPUDevice, writes };
};

describe('bankDepth basin land ring (#1183)', () => {
  it('casts from the same vertices as the lit bank, ring included', async () => {
    const curve = new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -200), vec3(60, 0, -320)], false);
    const edgesForProgress = (t: number): WaterEdges => ({ left: 7 + 10 * t, right: 12 });
    const { device, writes } = makeDevice();
    const pipe = await createBankDepthPipeline(device, { curve, edgesForProgress, footprint: null });
    const lit = buildBankStrips({ curve, edgesForProgress, footprint: null, basins: basinsForCurve(curve, { edgesForProgress }) });
    const cast = writes.get('bankDepth-pos') as Float32Array;
    expect(cast.length).toBe(lit.positions.length);
    expect(Array.from(cast)).toEqual(Array.from(lit.positions));
    expect(pipe.indexCount).toBe(lit.indices.length);
  });

  it('meets the terrain at the outer edge as the lit bank does (terrain-heightmap)', async () => {
    const curve = new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -200)], false);
    const { device, writes } = makeDevice();
    const outerHeightAt = (): number => 6;
    await createBankDepthPipeline(device, { curve, footprint: null, outerHeightAt });
    const lit = buildBankStrips({ curve, footprint: null, basins: basinsForCurve(curve, {}), outerHeightAt });
    expect(Array.from(writes.get('bankDepth-pos') as Float32Array)).toEqual(Array.from(lit.positions));
    expect(Math.max(...Array.from(lit.positions).filter((_, i) => i % 3 === 1))).toBeCloseTo(6);
  });
});
