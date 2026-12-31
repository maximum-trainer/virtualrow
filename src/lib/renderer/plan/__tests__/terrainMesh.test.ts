import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { TERRAIN_TILE_CELLS, buildTerrainMesh, type HeightField } from '../terrainMesh';

const CELL = 16;
const field = (
  tilesX: number,
  tilesZ: number,
  height: (x: number, z: number) => number,
  over: { tolerance?: (x: number, z: number) => number; inside?: (x: number, z: number) => boolean; wet?: (x: number, z: number) => boolean } = {},
): HeightField => {
  const cols = tilesX * TERRAIN_TILE_CELLS + 1;
  const rows = tilesZ * TERRAIN_TILE_CELLS + 1;
  const at = <T,>(f: (x: number, z: number) => T) => Array.from({ length: cols * rows }, (_, i) => f((i % cols) * CELL - 500, Math.floor(i / cols) * CELL + 300));
  return {
    originX: -500, originZ: 300, cell: CELL, cols, rows, reachM: 1700, treelineY: 1e4,
    heights: Float32Array.from(at(height)),
    inside: Uint8Array.from(at((x, z) => (over.inside?.(x, z) ?? true ? 1 : 0))),
    tolerance: Float32Array.from(at(over.tolerance ?? (() => 0.3))),
    ceiling: Uint8Array.from(at((x, z) => (over.wet?.(x, z) ? 1 : 0))),
  };
};
const hills = (seed: number) => (x: number, z: number): number =>
  40 * Math.sin(x / (170 + seed)) * Math.cos(z / 210) + 6 * Math.sin((x + z) / (45 + seed / 3));

/** Every edge used by one triangle only, as "x,z|x,z". */
const openEdges = (mesh: ReturnType<typeof buildTerrainMesh>): string[] => {
  const uses = new Map<string, number>();
  for (let t = 0; t < mesh.indices.length; t += 3) {
    for (let k = 0; k < 3; k += 1) {
      const a = mesh.indices[t + k]!;
      const b = mesh.indices[t + ((k + 1) % 3)]!;
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      uses.set(key, (uses.get(key) ?? 0) + 1);
    }
  }
  return [...uses].filter(([, n]) => n !== 2).map(([key]) => key);
};

describe('buildTerrainMesh', () => {
  it('draws flat land with two triangles a tile', () => {
    const mesh = buildTerrainMesh(field(2, 1, () => 5));
    expect(mesh.indices.length / 3).toBe(4);
    expect(mesh.tiles).toHaveLength(2);
    expect(mesh.heightAt(0, 700)).toBeCloseTo(5);
  });

  it('law: has no crack: every edge inside the field is shared by two triangles', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 60 }), fc.constantFrom(0.2, 1, 4), (seed, tol) => {
      const f = field(2, 2, hills(seed), { tolerance: (x) => tol * (1 + Math.abs(x) / 300) });
      const mesh = buildTerrainMesh(f);
      const maxX = f.originX + (f.cols - 1) * CELL;
      const maxZ = f.originZ + (f.rows - 1) * CELL;
      for (const key of openEdges(mesh)) {
        const [a, b] = key.split('|').map((i) => [mesh.positions[Number(i) * 3]!, mesh.positions[Number(i) * 3 + 2]!]);
        const onRim = (k: 0 | 1, v: number): boolean => a![k] === v && b![k] === v;
        expect(onRim(0, f.originX) || onRim(0, maxX) || onRim(1, f.originZ) || onRim(1, maxZ)).toBe(true);
      }
    }), { numRuns: 12 });
  });

  it('law: heightAt is the drawn triangle, at its corners and at its middle', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 60 }), (seed) => {
      const mesh = buildTerrainMesh(field(2, 1, hills(seed), { tolerance: () => 0.8 }));
      let worst = 0;
      for (let t = 0; t < mesh.indices.length; t += 3) {
        const p = [0, 1, 2].map((k) => mesh.indices[t + k]!).map((i) => [mesh.positions[i * 3]!, mesh.positions[i * 3 + 1]!, mesh.positions[i * 3 + 2]!] as const);
        const mean = (k: 0 | 1 | 2): number => (p[0]![k] + p[1]![k] + p[2]![k]) / 3;
        for (const [x, y, z] of [[mean(0), mean(1), mean(2)] as const, ...p]) worst = Math.max(worst, Math.abs((mesh.heightAt(x, z) ?? Infinity) - y));
      }
      expect(mesh.indices.length).toBeGreaterThan(0);
      expect(worst).toBeLessThan(1e-3);
    }), { numRuns: 8 });
  });

  it('spends fewer triangles where the tolerance is wider', () => {
    const fine = buildTerrainMesh(field(2, 2, hills(3), { tolerance: () => 0.2 }));
    const coarse = buildTerrainMesh(field(2, 2, hills(3), { tolerance: () => 4 }));
    expect(coarse.indices.length).toBeLessThan(fine.indices.length / 3);
  });

  it('never stands over the field on the water, however wide the tolerance', () => {
    const wet = (x: number, z: number): boolean => Math.hypot(x - 100, z - 800) < 150;
    const f = field(2, 1, (x, z) => (wet(x, z) ? -2 : 3), { tolerance: () => 50, wet });
    const mesh = buildTerrainMesh(f);
    for (let a = 0; a < 40; a += 1) {
      for (const r of [0, 60, 120]) expect(mesh.heightAt(100 + r * Math.cos(a), 800 + r * Math.sin(a))!).toBeLessThanOrEqual(-1.99);
    }
  });

  it('draws nothing where no corner is known land, and says so', () => {
    const mesh = buildTerrainMesh(field(3, 1, hills(1), { inside: (x) => x < 400 }));
    expect(mesh.tiles.every((t) => t.minX <= 400)).toBe(true);
    expect(mesh.heightAt(2000, 700)).toBeNull();
    expect(mesh.heightAt(-5000, 0)).toBeNull();
    expect(mesh.heightAt(0, 700)).not.toBeNull();
  });

  it('gives unit normals that lean away from a slope', () => {
    const mesh = buildTerrainMesh(field(1, 1, (x) => x * 0.5));
    expect(Math.hypot(mesh.normals[0]!, mesh.normals[1]!, mesh.normals[2]!)).toBeCloseTo(1);
    expect(mesh.normals[0]!).toBeLessThan(-0.4);
  });

  describe('with finer cells where the ground is worked', () => {
    const PER = 8;
    const f = field(2, 1, hills(9), { tolerance: () => 6 });
    const cells = new Set([10, 11, 12].flatMap((c) => [20, 21].map((r) => r * f.cols + c)).concat(20 * f.cols + TERRAIN_TILE_CELLS, 20 * f.cols + TERRAIN_TILE_CELLS - 1));
    /** A bump that is gone at the rim of the finer cells. */
    const offset = (i: number, j: number): number => (i > 10 * PER && i < 13 * PER && j > 20 * PER && j < 22 * PER ? 1.5 : 0);
    const mesh = buildTerrainMesh(f, { cells, per: PER, offset });
    const at = (i: number, j: number): [number, number] => [f.originX + (i * CELL) / PER, f.originZ + (j * CELL) / PER];

    it('lifts the ground there and nowhere else', () => {
      const plain = buildTerrainMesh(f, { cells, per: PER, offset: () => 0 });
      const [x, z] = at(11 * PER + 4, 21 * PER);
      expect(mesh.heightAt(x, z)! - plain.heightAt(x, z)!).toBeCloseTo(1.5);
      for (const [u, v] of [at(9 * PER, 20 * PER + 3), at(40 * PER, 12 * PER)]) expect(mesh.heightAt(u, v)).toBeCloseTo(plain.heightAt(u, v)!);
      expect(mesh.indices.length).toBeGreaterThan(buildTerrainMesh(f).indices.length);
    });

    it('spends its triangles where the worked ground bends, not on level yards', () => {
      const flat = field(2, 1, () => 5);
      const yard = new Set(Array.from({ length: 36 }, (_, k) => (20 + Math.floor(k / 6)) * flat.cols + 10 + (k % 6)));
      // Level 1.5 m up, with banks 4 m wide just inside its rim.
      const rise = (i: number, j: number): number => 1.5 * Math.max(0, Math.min(1, (Math.min(i - 10 * PER, 16 * PER - i, j - 20 * PER, 26 * PER - j) * (CELL / PER)) / 4));
      const plain = buildTerrainMesh(flat, { cells: yard, per: PER, offset: () => 0 });
      const worked = buildTerrainMesh(flat, { cells: yard, per: PER, offset: rise });
      const spent = (m: typeof mesh): number => (m.indices.length - plain.indices.length) / 3 + yard.size * 2;
      expect(plain.indices.length - buildTerrainMesh(flat).indices.length).toBeLessThan(yard.size * 200);
      expect(spent(worked)).toBeLessThan((yard.size * PER * PER * 2) / 2);
      const [x, z] = at(13 * PER, 23 * PER);
      expect(worked.heightAt(x, z)).toBeCloseTo(6.5);
      expect(Math.abs(worked.heightAt(...at(10 * PER + 2, 23 * PER + 3))! - (5 + rise(10 * PER + 2, 23 * PER + 3)))).toBeLessThan(0.26);
    });

    it('hands them out in blocks of their own, each boxed round what it draws', () => {
      const blocks = mesh.tiles.filter((tile) => tile.maxX - tile.minX < TERRAIN_TILE_CELLS * CELL);
      expect(blocks.length).toBeGreaterThan(1);
      expect(mesh.tiles.reduce((n, tile) => n + tile.count, 0)).toBe(mesh.indices.length);
      for (const { first, count, minX, maxX, minY, maxY, minZ, maxZ } of mesh.tiles) for (let k = first; k < first + count; k += 1) {
        const [x, y, z] = [0, 1, 2].map((o) => mesh.positions[mesh.indices[k]! * 3 + o]!);
        expect(x! >= minX && x! <= maxX && y! >= minY && y! <= maxY && z! >= minZ && z! <= maxZ).toBe(true);
      }
    });

    it('opens no crack at their rim', () => {
      let worst = 0;
      for (const cell of cells) {
        const [c, r] = [cell % f.cols, Math.floor(cell / f.cols)];
        for (let k = 0; k <= 32; k += 1) {
          const [x0, z0] = [f.originX + c * CELL, f.originZ + r * CELL];
          const t = (k / 32) * CELL;
          for (const [x, z, nx, nz] of [[x0 + t, z0, 0, 1], [x0 + t, z0 + CELL, 0, 1], [x0, z0 + t, 1, 0], [x0 + CELL, z0 + t, 1, 0]] as const) {
            worst = Math.max(worst, Math.abs(mesh.heightAt(x + nx * 1e-3, z + nz * 1e-3)! - mesh.heightAt(x - nx * 1e-3, z - nz * 1e-3)!));
          }
        }
      }
      expect(worst).toBeLessThan(0.01);
    });

    it('covers the ground once: as much area with them as without', () => {
      const area = (m: typeof mesh): number => {
        let sum = 0;
        for (let t = 0; t < m.indices.length; t += 3) {
          const [a, b, c] = [0, 1, 2].map((k) => m.indices[t + k]! * 3);
          sum += Math.abs((m.positions[b!]! - m.positions[a!]!) * (m.positions[c! + 2]! - m.positions[a! + 2]!) - (m.positions[c!]! - m.positions[a!]!) * (m.positions[b! + 2]! - m.positions[a! + 2]!)) / 2;
        }
        return sum;
      };
      expect(area(mesh) / area(buildTerrainMesh(f))).toBeCloseTo(1, 4);
    });

    it('draws a slanting edge without teeth, whichever way it runs', () => {
      const flat = field(2, 1, () => 5);
      for (const way of [1, -1]) {
        const over = (i: number, j: number): number => i - 11.5 * PER + way * (j - 21 * PER);
        const bank = buildTerrainMesh(flat, { cells, per: PER, offset: (i, j) => (i > 10 * PER && i < 13 * PER && j > 20 * PER && j < 22 * PER && over(i, j) >= 0 ? 1.5 : 0) });
        for (let k = -4; k <= 4; k += 0.25) {
          const [x, z] = at(11.5 * PER + k - 0.5, 21 * PER - way * k);
          expect(bank.heightAt(x, z)).toBeCloseTo(5 + 0.75, 2);
        }
      }
    });

    it('keeps a dug bank turf, and a cliff’s wall bare rock', () => {
      const wall = (i: number, j: number): number => (i > 10 * PER && i < 13 * PER && j > 20 * PER && j < 22 * PER ? Math.max(0, i - 11 * PER) * (CELL / PER) * 2 : 0);
      const steepest = (bare?: ReadonlySet<number>): number => {
        const m = buildTerrainMesh(field(2, 1, () => 5), { cells, per: PER, offset: wall, ...(bare ? { bare } : {}) });
        let most = 0;
        for (let v = 0; v < m.normals.length; v += 3) most = Math.max(most, Math.hypot(m.normals[v]!, m.normals[v + 2]!) / m.normals[v + 1]!);
        return most;
      };
      expect(steepest()).toBeLessThan(0.7);
      expect(steepest(cells)).toBeGreaterThan(1.5);
    });

    it('says the height it draws there too', () => {
      let worst = 0;
      for (let t = 0; t < mesh.indices.length; t += 3) {
        const p = [0, 1, 2].map((k) => mesh.indices[t + k]! * 3);
        const mean = (o: number): number => (mesh.positions[p[0]! + o]! + mesh.positions[p[1]! + o]! + mesh.positions[p[2]! + o]!) / 3;
        worst = Math.max(worst, Math.abs(mesh.heightAt(mean(0), mean(2))! - mean(1)));
      }
      expect(worst).toBeLessThan(1e-3);
    });
  });
});
