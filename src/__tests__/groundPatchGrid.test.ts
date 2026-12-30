import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { boxDistance, patchBox, PATCH_KINDS, type GroundPatch } from '../lib/scenery/groundPatches';
import { LAID_SURFACES, STREET_STYLES } from '../lib/scenery/streetStyles';
import { CELL_MAX, groundPatchWgsl, streetSurfaceWgsl, packGroundPatches, patchesAt, WAY_WIDEN_MAX_M } from '../lib/renderer/plan/groundPatchGrid';

const coordinate = fc.double({ min: -900, max: 900, noNaN: true });
const step = fc.double({ min: -70, max: 70, noNaN: true });
const patches = fc.array(
  fc.tuple(coordinate, coordinate, step, step, fc.double({ min: 0.3, max: 9, noNaN: true }), fc.constantFrom(...PATCH_KINDS))
    .map(([ax, az, dx, dz, half, kind]): GroundPatch => ({ ax, az, bx: ax + dx, bz: az + dz, half, kind })),
  { minLength: 1, maxLength: CELL_MAX },
);

describe('packGroundPatches', () => {
  it('lists every patch over a point in the point\'s cell, in painting order', () => {
    fc.assert(fc.property(patches, fc.nat(), fc.double({ min: 0, max: 1, noNaN: true }), (list, pick, t) => {
      const grid = packGroundPatches(list)!;
      const p = list[pick % list.length]!;
      const x = p.ax + (p.bx - p.ax) * t;
      const z = p.az + (p.bz - p.az) * t;
      const found = patchesAt(grid, x, z);
      for (const q of list) if (boxDistance(patchBox(q), x, z) < 0) expect(found).toContain(PATCH_KINDS.indexOf(q.kind));
      expect([...found].sort((a, b) => a - b)).toEqual(found);
    }));
  });

  it('has nothing to draw without patches, and lists none far from them', () => {
    expect(packGroundPatches([])).toBeNull();
    const grid = packGroundPatches([{ kind: 'path', ax: 0, az: 0, bx: 10, bz: 0, half: 1 }])!;
    expect(patchesAt(grid, 100, 100)).toEqual([]);
    expect(patchesAt(grid, -5000, 0)).toEqual([]);
  });

  it('drops what is painted first when a cell is too full', () => {
    const many = Array.from({ length: 30 }, (_, i): GroundPatch => ({ kind: i < 20 ? 'bed' : 'road', ax: 1, az: 1, bx: 3, bz: 1, half: 1 }));
    const found = patchesAt(packGroundPatches(many)!, 2, 1);
    expect(found).toHaveLength(CELL_MAX);
    expect(found.filter((k) => k === PATCH_KINDS.indexOf('road'))).toHaveLength(10);
  });

  it('stores only the blocks a long course touches', () => {
    const along = Array.from({ length: 1000 }, (_, i): GroundPatch => ({ kind: 'path', ax: i * 10, az: i * 10, bx: i * 10 + 10, bz: i * 10 + 10, half: 1 }));
    const grid = packGroundPatches(along)!;
    expect(grid.cells.byteLength + grid.patches.byteLength).toBeLessThan(700_000);
  });
});

describe('groundPatchWgsl', () => {
  it('binds the grid only when there is one', () => {
    expect(groundPatchWgsl(false)).not.toContain('@group(3)');
    expect(groundPatchWgsl(true)).toContain('@group(3) @binding(1)');
  });

  it('takes its colours and road lines from the region (the laws on them are in streetStyles.test.ts)', () => {
    const plain = streetSurfaceWgsl();
    expect(plain).toContain('CENTRE_DASHED: bool = false');
    const boston = streetSurfaceWgsl(STREET_STYLES['north-east-america']);
    expect(boston).toContain('CENTRE_DOUBLE: bool = true');
    expect(boston).not.toBe(plain);
    const colour = (code: string, name: string) => new RegExp(`const STREET_${name}: vec3<f32> = (.*);`).exec(code)?.[1];
    for (const name of ['ASPHALT', 'SETTS', 'SLABS', 'BRICK', 'CONCRETE', 'GRAVEL', 'PATH', 'EARTH', 'KERB', 'CENTRELINE', 'EDGELINE']) expect(colour(plain, name)).toMatch(/^vec3<f32>\([\d.]+, [\d.]+, [\d.]+\)$/);
    expect(colour(boston, 'CENTRELINE')).not.toBe(colour(plain, 'CENTRELINE'));
  });

  it('shades from the top down and stops where the ground is covered', () => {
    expect(groundPatchWgsl(true)).toContain('let at = first + count - 1u - k;');
    expect(groundPatchWgsl(true)).toContain('if (open < 0.004) { break; }');
  });

  it('carries what a patch is laid in to the shader, plain when it says nothing', () => {
    const at = (surface?: GroundPatch['surface']) => packGroundPatches([{ kind: 'path', ax: 0, az: 0, bx: 10, bz: 0, half: 1, ...(surface ? { surface } : {}) }])!.patches[4 + 6];
    expect(at()).toBe(0);
    LAID_SURFACES.forEach((s, i) => expect(at(s)).toBe(i));
    LAID_SURFACES.forEach((s, i) => expect(streetSurfaceWgsl()).toContain(`const LAID_${s.toUpperCase()}: u32 = ${i}u;`));
  });

  it('files a way as far past its edge as the shader widens it far off', () => {
    // Its edge is at z = 10.7; the next cell starts at 12.
    const near = packGroundPatches([{ kind: 'path', ax: 3, az: 9.7, bx: 9, bz: 9.7, half: 1 }])!;
    expect(patchesAt(near, 6, 10.7 + WAY_WIDEN_MAX_M - 0.01)).toHaveLength(1);
    expect(groundPatchWgsl(true)).toContain(`${WAY_WIDEN_MAX_M.toFixed(2)}), way)`);
  });

  it('knows every kind by its painting order', () => {
    PATCH_KINDS.forEach((k, i) => expect(groundPatchWgsl(true)).toContain(`const PATCH_${k.toUpperCase()}: u32 = ${i}u;`));
  });

  it('paints one colour a surface when plain: the same grid, bindings and edges, without noise or joints', () => {
    const plain = groundPatchWgsl(true, 'plain');
    expect(plain).toContain('@group(3) @binding(1)');
    expect(plain).toContain('fn paintGroundPatches(base: vec3<f32>, xz: vec2<f32>, dx: vec2<f32>, dy: vec2<f32>) -> vec4<f32>');
    expect(plain).toContain(`${WAY_WIDEN_MAX_M.toFixed(2)}), way)`);
    expect(plain).not.toMatch(/valueNoise|hash12|joint\(|laidSurface/);
    expect(groundPatchWgsl(true)).toMatch(/valueNoise/);
    expect(groundPatchWgsl(true, 'full')).toBe(groundPatchWgsl(true));
    expect(groundPatchWgsl(false, 'plain')).toBe(groundPatchWgsl(false));
  });
});
