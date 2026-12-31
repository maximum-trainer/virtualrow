/**
 * `terrain-heightmap` — a regular height field as a conforming triangle mesh
 * whose density follows a tolerance given at every point, and the height of
 * that very mesh at any (x, z).
 *
 * Each tile of {@link TERRAIN_TILE_CELLS} cells is halved into right
 * triangles down to the field's cells (a right-triangulated irregular
 * network). A triangle is split where the field strays further from it than
 * the tolerance allows. The errors are gathered over the whole field, finest
 * level first, so a triangle is split whenever a triangle below it is, on
 * either side of a tile's edge: neighbours always share whole edges and no
 * crack can open.
 *
 * The mesh is built once per route and never changes detail while rowing, so
 * nothing can pop. A geographic surface like the bank strip (#623 exception).
 */

import { fineSquares, foldsAcross, type FineCells } from './fineCells';

/** Cells along a tile's side: a power of two. */
export const TERRAIN_TILE_CELLS = 64;
/** Cells along the side of a block of finer ones, which is left out when out of view. */
const FINE_BLOCK_CELLS = 8;

export interface HeightField {
  /** World x, z of vertex (0, 0); vertex (c, r) is at origin + (c, r) * cell. */
  readonly originX: number;
  readonly originZ: number;
  /** Metres between vertices. */
  readonly cell: number;
  /** Vertices a side: a multiple of {@link TERRAIN_TILE_CELLS}, plus one. */
  readonly cols: number;
  readonly rows: number;
  /** World y of every vertex, row-major. */
  readonly heights: Float32Array;
  /** 1 where the land is known. A triangle with no such corner is not drawn. */
  readonly inside: Uint8Array;
  /** How far the mesh may stray from the field at each vertex, metres. */
  readonly tolerance: Float32Array;
  /** 1 where the mesh may not stray above the field at all: on the water. */
  readonly ceiling: Uint8Array;
  /** How far from the eye the land is drawn, metres. */
  readonly reachM: number;
  /** World y of the treeline. */
  readonly treelineY: number;
}

export interface TerrainTile {
  readonly minX: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxZ: number;
  readonly minY: number;
  readonly maxY: number;
  /** The tile's run in the index list. */
  readonly first: number;
  readonly count: number;
}

export interface TerrainMesh {
  /** How far from the eye it is drawn, metres. */
  readonly reachM: number;
  /** World y of the treeline (`highland.ts`). */
  readonly treelineY: number;
  /** x, y, z per vertex, world. */
  readonly positions: Float32Array;
  /** Unit normals from the field, so a coarse triangle still shades smoothly. */
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
  readonly tiles: readonly TerrainTile[];
  /** The mesh's own height at (x, z); null where it draws nothing. */
  readonly heightAt: (x: number, z: number) => number | null;
}

/** One triangle of the hierarchy: right angle at c, a-b its longest side, m that side's middle. */
type Triangle = readonly [ax: number, az: number, bx: number, bz: number, cx: number, cz: number];

const N = TERRAIN_TILE_CELLS;
const ROOTS: readonly Triangle[] = [
  [0, 0, N, N, N, 0],
  [N, N, 0, 0, 0, N],
];

/** Whether the triangle can be halved: its shortest halves still end on vertices. */
const halvable = ([ax, az, , , cx, cz]: Triangle): boolean => Math.abs(ax - cx) + Math.abs(az - cz) > 1;

/** The triangles that can be halved, a list per level, coarsest first: the same for every tile. */
const levelsOf = (): Int16Array[] => {
  const out: Int16Array[] = [];
  let level: Triangle[] = [...ROOTS];
  while (level.length > 0 && level.every(halvable)) {
    out.push(Int16Array.from(level.flat()));
    level = level.flatMap(([ax, az, bx, bz, cx, cz]): Triangle[] => {
      const mx = (ax + bx) / 2;
      const mz = (az + bz) / 2;
      return [[cx, cz, ax, az, mx, mz], [bx, bz, cx, cz, mx, mz]];
    });
  }
  return out;
};
const LEVELS = levelsOf();

/** An error no tolerance allows: the mesh would stand over the water. */
const FORBIDDEN = 1e9;

/** Each vertex's error over its tolerance, no less than any error in the triangles below it. */
const gatherErrors = (field: HeightField, tiles: readonly number[], fine: FineCells | null): Float32Array => {
  const { cols, heights, tolerance, ceiling } = field;
  const errors = new Float32Array(heights.length);
  // Round a finer cell the mesh goes down to the field's own cells.
  for (const cell of fine?.cells ?? []) for (const i of [cell, cell + 1, cell + cols, cell + cols + 1]) errors[i] = FORBIDDEN;
  for (let l = LEVELS.length - 1; l >= 0; l -= 1) {
    const level = LEVELS[l]!;
    const finest = l === LEVELS.length - 1;
    for (const corner of tiles) {
      for (let k = 0; k < level.length; k += 6) {
        const a = corner + level[k + 1]! * cols + level[k]!;
        const b = corner + level[k + 3]! * cols + level[k + 2]!;
        const c = corner + level[k + 5]! * cols + level[k + 4]!;
        const m = (a + b) / 2;
        const over = (heights[a]! + heights[b]!) / 2 - heights[m]!;
        let e = over > 1e-3 && ceiling[m] === 1 ? FORBIDDEN : Math.abs(over) / tolerance[m]!;
        if (!finest) e = Math.max(e, errors[(a + c) / 2]!, errors[(b + c) / 2]!);
        if (e > errors[m]!) errors[m] = e;
      }
    }
  }
  return errors;
};

export const buildTerrainMesh = (field: HeightField, fine: FineCells | null = null): TerrainMesh => {
  const { cols, rows, cell, heights, inside, originX, originZ } = field;
  // The tiles with any known land, by the index of their first vertex.
  const corners: number[] = [];
  const has = new Set<number>();
  for (let r = 0; r + N < rows; r += N) {
    for (let c = 0; c + N < cols; c += N) {
      let any = false;
      for (let j = 0; j <= N && !any; j += 1) {
        const from = (r + j) * cols + c;
        for (let i = from; i <= from + N && !any; i += 1) any = inside[i] === 1;
      }
      if (any) {
        corners.push(r * cols + c);
        has.add(r * cols + c);
      }
    }
  }
  const errors = gatherErrors(field, corners, fine);

  const numbered = new Int32Array(heights.length).fill(-1);
  const used: number[] = [];
  const indices: number[] = [];
  const tiles: TerrainTile[] = [];
  const isFine = (cell: number): boolean => fine !== null && fine.cells.has(cell);
  /** The field's slopes along x and z at a vertex. */
  const slopes = (i: number): readonly [number, number] => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    const west = Math.max(0, c - 1);
    const east = Math.min(cols - 1, c + 1);
    const north = Math.max(0, r - 1);
    const south = Math.min(rows - 1, r + 1);
    return [
      (heights[r * cols + east]! - heights[r * cols + west]!) / ((east - west) * cell),
      (heights[south * cols + c]! - heights[north * cols + c]!) / ((south - north) * cell),
    ];
  };
  const squares = fine ? fineSquares(field, fine, slopes) : null;
  // The finer cells, in the order they are met; their vertices come after all of the field's.
  const fineCells: number[] = [];
  /** A block of finer cells, a tile of its own, whose triangles follow the first `after` of the field's own. */
  const fineRuns: { readonly after: number; readonly tile: number; readonly from: number; readonly to: number; readonly count: number }[] = [];
  let fineCount = 0;
  const numberOf = (i: number): number => {
    if (numbered[i] === -1) numbered[i] = used.push(i) - 1;
    return numbered[i]!;
  };
  for (const corner of corners) {
    const first = indices.length + fineCount;
    let minY = Infinity;
    let maxY = -Infinity;
    const walk = (a: number, b: number, c: number, more: boolean): void => {
      const m = (a + b) / 2;
      if (more && errors[m]! > 1) {
        // The halves end on vertices as long as c-a is longer than one cell.
        const d = Math.abs(c - m);
        const still = d !== 1 && d !== cols;
        walk(c, a, m, still);
        walk(b, c, m, still);
        return;
      }
      if (inside[a] === 0 && inside[b] === 0 && inside[c] === 0) return;
      if (fine && Math.abs(c - a) + Math.abs(c - b) === cols + 1 && isFine(Math.min(a, b, c, a + b - c))) return;
      for (const i of [a, c, b]) {
        indices.push(numberOf(i));
        minY = Math.min(minY, heights[i]!);
        maxY = Math.max(maxY, heights[i]!);
      }
    };
    for (const [ax, az, bx, bz, cx, cz] of ROOTS) walk(corner + az * cols + ax, corner + bz * cols + bx, corner + cz * cols + cx, true);
    const x = originX + (corner % cols) * cell;
    const z = originZ + Math.floor(corner / cols) * cell;
    if (indices.length + fineCount > first) tiles.push({ minX: x, minZ: z, maxX: x + N * cell, maxZ: z + N * cell, minY, maxY, first, count: indices.length + fineCount - first });
    // The finer cells in blocks of their own: a whole tile of them is mostly out of view.
    for (let block = 0; fine && block < (N / FINE_BLOCK_CELLS) ** 2; block += 1) {
      const [bi, bj] = [(block * FINE_BLOCK_CELLS) % N, Math.floor((block * FINE_BLOCK_CELLS) / N) * FINE_BLOCK_CELLS];
      const run = fineCells.length;
      let count = 0;
      for (let k = 0; k < FINE_BLOCK_CELLS * FINE_BLOCK_CELLS; k += 1) {
        const at = corner + (bj + Math.floor(k / FINE_BLOCK_CELLS)) * cols + bi + (k % FINE_BLOCK_CELLS);
        if (isFine(at)) count += squares!.squaresOf(fineCells[fineCells.push(at) - 1]!).length * 2;
      }
      if (count === 0) continue;
      const [minX, minZ, side] = [x + bi * cell, z + bj * cell, FINE_BLOCK_CELLS * cell];
      fineRuns.push({ after: indices.length, tile: tiles.length, from: run, to: fineCells.length, count });
      tiles.push({ minX, minZ, maxX: minX + side, maxZ: minZ + side, minY: 0, maxY: 0, first: indices.length + fineCount, count });
      fineCount += count;
    }
  }

  const all = new Uint32Array(indices.length + fineCount);
  let run = 0;
  let shift = 0;
  indices.forEach((v, k) => {
    while (run < fineRuns.length && fineRuns[run]!.after <= k) {
      shift += fineRuns[run]!.count;
      run += 1;
    }
    all[k + shift] = v;
  });
  // The squares' corners, cell by cell.
  const across = (fine?.per ?? 1) + 1;
  const corner = new Int32Array(across * across);
  const spots: number[] = [];
  for (const { tile, from, to } of fineRuns) {
    let k = tiles[tile]!.first;
    let [minY, maxY] = [Infinity, -Infinity];
    for (let nth = from; nth < to; nth += 1) {
      const under = fineCells[nth]!;
      const list = squares!.squaresOf(under);
      corner.fill(-1);
      const vertexOf = (i: number, j: number): number => {
        const o = j * across + i;
        if (corner[o] === -1) corner[o] = used.length + spots.push(under, i, j) / 3 - 1;
        return corner[o]!;
      };
      for (let q = 0; q < list.length; q += 3) {
        const [i, j, side] = [list[q]!, list[q + 1]!, list[q + 2]!];
        const [a, b, c, d] = [vertexOf(i, j), vertexOf(i + side, j), vertexOf(i, j + side), vertexOf(i + side, j + side)];
        const ys = [squares!.heightOf(under, i, j), squares!.heightOf(under, i + side, j), squares!.heightOf(under, i, j + side), squares!.heightOf(under, i + side, j + side)] as const;
        minY = Math.min(minY, ...ys);
        maxY = Math.max(maxY, ...ys);
        for (const v of foldsAcross(...ys) ? [a, c, b, b, c, d] : [a, c, d, a, d, b]) all[k++] = v;
      }
    }
    // As high as its worked ground.
    tiles[tile] = { ...tiles[tile]!, minY, maxY };
  }
  const positions = new Float32Array((used.length + spots.length / 3) * 3);
  const normals = new Float32Array(positions.length);
  const place = (v: number, x: number, y: number, z: number, sx: number, sz: number): void => {
    const len = Math.hypot(sx, 1, sz);
    positions.set([x, y, z], v * 3);
    normals.set([-sx / len, 1 / len, -sz / len], v * 3);
  };
  used.forEach((i, v) => place(v, originX + (i % cols) * cell, heights[i]!, originZ + Math.floor(i / cols) * cell, ...slopes(i)));
  const step = cell / (fine?.per ?? 1);
  for (let k = 0; k < spots.length; k += 3) {
    const [under, i, j] = [spots[k]!, spots[k + 1]!, spots[k + 2]!];
    place(used.length + k / 3, originX + (under % cols) * cell + i * step, squares!.heightOf(under, i, j), originZ + Math.floor(under / cols) * cell + j * step, ...squares!.slopeOf(under, i, j));
  }
  const heightAt = (x: number, z: number): number | null => {
    const u = (x - originX) / cell;
    const v = (z - originZ) / cell;
    if (!(u >= 0 && v >= 0 && u <= cols - 1 && v <= rows - 1)) return null;
    const tc = Math.min(Math.floor(u / N), (cols - 1) / N - 1) * N;
    const tr = Math.min(Math.floor(v / N), (rows - 1) / N - 1) * N;
    const corner = tr * cols + tc;
    if (!has.has(corner)) return null;
    const fc = Math.min(Math.floor(u), cols - 2);
    const fr = Math.min(Math.floor(v), rows - 2);
    const under = fr * cols + fc;
    if (squares && isFine(under)) return squares.heightAt(under, u - fc, v - fr);
    const px = u - tc;
    const pz = v - tr;
    let [ax, az, bx, bz, cx, cz] = px >= pz ? ROOTS[0]! : ROOTS[1]!;
    const index = (i: number, j: number): number => corner + j * cols + i;
    while (Math.abs(ax - cx) + Math.abs(az - cz) > 1) {
      const mx = (ax + bx) / 2;
      const mz = (az + bz) / 2;
      if (!(errors[index(mx, mz)]! > 1)) break;
      // The half on a's side of the line from c to m.
      const nearA = (px - mx) * (ax - bx) + (pz - mz) * (az - bz) >= 0;
      [ax, az, bx, bz, cx, cz] = nearA ? [cx, cz, ax, az, mx, mz] : [bx, bz, cx, cz, mx, mz];
    }
    const a = index(ax, az);
    const b = index(bx, bz);
    const c = index(cx, cz);
    if (inside[a] === 0 && inside[b] === 0 && inside[c] === 0) return null;
    // The legs c-a and c-b meet at a right angle and are equally long.
    const leg2 = (ax - cx) ** 2 + (az - cz) ** 2;
    const s = ((px - cx) * (ax - cx) + (pz - cz) * (az - cz)) / leg2;
    const t = ((px - cx) * (bx - cx) + (pz - cz) * (bz - cz)) / leg2;
    return heights[c]! + (heights[a]! - heights[c]!) * s + (heights[b]! - heights[c]!) * t;
  };

  return { reachM: field.reachM, treelineY: field.treelineY, positions, normals, indices: all, tiles, heightAt };
};
