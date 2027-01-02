/**
 * `terrain-heightmap` — the cells of the terrain drawn finer than its field,
 * where the ground is worked or a cliff cut (`terrainMesh.ts`). A cell is one
 * square, quartered only where the ground, or the light on it, bends: a level
 * yard needs no more triangles than the hill it was cut from.
 *
 * Where a large square meets small ones, their vertices on its side are put on
 * that side's line, so no crack can open. Pure.
 */
export interface FineCells {
  /** The cells, by the index of their first vertex. */
  readonly cells: ReadonlySet<number>;
  /** Steps along a cell's side. */
  readonly per: number;
  /** Metres the ground lies over the field at step (i, j), counted from the field's origin; 0 on their rim and outside. */
  readonly offset: (i: number, j: number) => number;
  /** Those of them that are bare rock where they are steep, not turf on a dug bank. */
  readonly bare?: ReadonlySet<number>;
  /** Those of them far enough off for squares of two steps, but on turf not where that is too far from the ground. */
  readonly far?: ((cell: number) => boolean) | undefined;
}

/** The field as the finer cells need it. */
interface Field {
  readonly cell: number;
  readonly cols: number;
  readonly rows: number;
  readonly heights: Float32Array;
  readonly tolerance: Float32Array;
}

export interface FineSquares {
  /** The cell's squares, three numbers each: first step along x, along z, and side in steps. */
  readonly squaresOf: (cell: number) => readonly number[];
  readonly heightOf: (cell: number, i: number, j: number) => number;
  /** Metres up a metre along x or z, for the light. */
  readonly slopeOf: (cell: number, i: number, j: number) => readonly [number, number];
  /** The drawn height at (s, t) of the way across the cell. */
  readonly heightAt: (cell: number, s: number, t: number) => number;
}

/** A square may stray from the ground by this share of what the field's mesh may there, between these, metres. */
const STRAY_SHARE = 0.3;
const STRAY_M = [0.06, 0.4] as const;
/** The slopes inside a square may be this far off those between its corners, metres a metre, for each metre it may stray, and at least the second. */
const LIGHT_PER_M = 1.2;
const LIGHT_MIN = 0.15;
/** How far a square of two steps may stray in the distance, metres; on bare rock, which the kit's own covers, any way. */
const FAR_STRAY_M = 0.6;
/** Bare rock has breaks of its own to hide them: how far a square may stray there, and its slopes. */
const ROCK_STRAY_M = 0.2;
const ROCK_LIGHT = 0.6;
/** A dug bank is shaded no steeper than this, metres a metre: short of where rock shows (`highland.ts`), with its noise. */
const TURF_SLOPE = 0.62;

/** Whether a square folds from its second to its third corner: along whichever diagonal is nearer level, so a bank's edge runs on without teeth. */
export const foldsAcross = (y00: number, y10: number, y01: number, y11: number): boolean => Math.abs(y10 - y01) < Math.abs(y00 - y11) - 1e-3;

/** The height at (s, t) of a square folded so. */
const folded = (y00: number, y10: number, y01: number, y11: number, s: number, t: number): number => {
  if (foldsAcross(y00, y10, y01, y11)) return s + t <= 1 ? y00 + (y10 - y00) * s + (y01 - y00) * t : y11 + (y01 - y11) * (1 - s) + (y10 - y11) * (1 - t);
  return s >= t ? y00 + (y10 - y00) * s + (y11 - y10) * t : y00 + (y01 - y00) * t + (y11 - y01) * s;
};

const mix4 = (a: number, b: number, c: number, d: number, s: number, t: number): number => (a * (1 - s) + b * s) * (1 - t) + (c * (1 - s) + d * s) * t;

/** A dug bank is turfed however steep: only where the land itself is steeper is it shaded so. */
const turfed = (sx: number, sz: number, land: number): readonly [number, number] => {
  const own = Math.hypot(sx, sz);
  const most = Math.max(TURF_SLOPE, land);
  return own > most ? [(sx * most) / own, (sz * most) / own] : [sx, sz];
};

/** The height and shading slope at every step of each fine cell, by the cell's place in `nthOf`. */
const sampleCells = (field: Field, fine: FineCells, slopes: (vertex: number) => readonly [number, number], nthOf: ReadonlyMap<number, number>): { y: Float32Array; slopeX: Float32Array; slopeZ: Float32Array } => {
  const { cell, cols, heights } = field;
  const { cells, per, offset, bare } = fine;
  const across = per + 1;
  const size = across * across;
  const y = new Float32Array(cells.size * size);
  const slopeX = new Float32Array(y.length);
  const slopeZ = new Float32Array(y.length);
  const wide = per + 3;
  const lift = new Float32Array(wide * wide);
  const step = cell / per;
  for (const [at, nth] of nthOf) {
    const [i0, j0] = [(at % cols) * per, Math.floor(at / cols) * per];
    for (let j = 0; j < wide; j += 1) for (let i = 0; i < wide; i += 1) lift[j * wide + i] = offset(i0 + i - 1, j0 + j - 1);
    const corners = [at, at + 1, at + cols, at + cols + 1] as const;
    const [a, b, c, d] = [slopes(corners[0]), slopes(corners[1]), slopes(corners[2]), slopes(corners[3])];
    const isBare = bare?.has(at) === true;
    for (let j = 0; j <= per; j += 1) for (let i = 0; i <= per; i += 1) {
      const [s, t, o, v] = [i / per, j / per, (j + 1) * wide + i + 1, nth * size + j * across + i];
      y[v] = mix4(heights[corners[0]]!, heights[corners[1]]!, heights[corners[2]]!, heights[corners[3]]!, s, t) + lift[o]!;
      // The field's slope passes on into a finer cell, and the worked ground's comes on top.
      const [landX, landZ] = [mix4(a[0], b[0], c[0], d[0], s, t), mix4(a[1], b[1], c[1], d[1], s, t)];
      const [sx, sz] = turfed(landX + (lift[o + 1]! - lift[o - 1]!) / (2 * step), landZ + (lift[o + wide]! - lift[o - wide]!) / (2 * step), isBare ? Infinity : Math.hypot(landX, landZ));
      slopeX[v] = sx;
      slopeZ[v] = sz;
    }
  }
  return { y, slopeX, slopeZ };
};

export const fineSquares = (field: Field, fine: FineCells, slopes: (vertex: number) => readonly [number, number]): FineSquares => {
  const { cols, tolerance } = field;
  const { cells, per, bare, far } = fine;
  const across = per + 1;
  const size = across * across;
  const nthOf = new Map([...cells].map((at, nth): [number, number] => [at, nth]));
  const { y, slopeX, slopeZ } = sampleCells(field, fine, slopes, nthOf);

  /** Whether the ground in a square is as good as flat, and evenly lit. */
  const plain = (base: number, i: number, j: number, side: number, stray: number, light: number): boolean => {
    const at = (v: Float32Array, p: number, q: number): number => v[base + q * across + p]!;
    const corner = (v: Float32Array): readonly [number, number, number, number] => [at(v, i, j), at(v, i + side, j), at(v, i, j + side), at(v, i + side, j + side)];
    const [h, lx, lz] = [corner(y), corner(slopeX), corner(slopeZ)];
    for (let q = 0; q <= side; q += 1) for (let p = 0; p <= side; p += 1) {
      const [s, t] = [p / side, q / side];
      if (Math.abs(folded(...h, s, t) - at(y, i + p, j + q)) > stray) return false;
      if (Math.abs(mix4(...lx, s, t) - at(slopeX, i + p, j + q)) > light || Math.abs(mix4(...lz, s, t) - at(slopeZ, i + p, j + q)) > light) return false;
    }
    return true;
  };
  const squares = new Map<number, number[]>();
  /** Each step's square, by its place in the cell's list. */
  const under = new Uint16Array(cells.size * per * per);
  const bySide = new Map<number, [number, number, number][]>();
  for (const [at, nth] of nthOf) {
    const isBare = bare?.has(at) === true;
    const stray = Math.max(STRAY_M[0], Math.min(STRAY_M[1], STRAY_SHARE * tolerance[at]!), isBare ? ROCK_STRAY_M : 0);
    const light = isBare ? ROCK_LIGHT : Math.max(LIGHT_MIN, LIGHT_PER_M * stray);
    const isFar = far?.(at) === true;
    const list: number[] = [];
    const cover = (i: number, j: number, side: number): void => {
      const kept = side === 1 || plain(nth * size, i, j, side, stray, light) || (isFar && side === 2 && (isBare || plain(nth * size, i, j, side, FAR_STRAY_M, Infinity)));
      if (!kept) {
        // Halves while it can; the odd steps of an uneven count one by one.
        const half = side % 2 === 0 ? side / 2 : 1;
        for (let q = 0; q < side; q += half) for (let p = 0; p < side; p += half) cover(i + p, j + q, half);
        return;
      }
      for (let q = 0; q < side; q += 1) under.fill(list.length / 3, nth * per * per + (j + q) * per + i, nth * per * per + (j + q) * per + i + side);
      list.push(i, j, side);
      if (side > 1) {
        // Appended, not copied: a city has hundreds of thousands of them.
        const same = bySide.get(side);
        if (same) same.push([at, i, j]);
        else bySide.set(side, [[at, i, j]]);
      }
    };
    cover(0, 0, per);
    squares.set(at, list);
  }

  // Largest first: the ends of a smaller square's side may themselves lie on a larger one's.
  const put = (at: number, i: number, j: number, value: number): void => {
    for (const [cellAt, p, q] of [[at, i, j], [at - 1, i + per, j], [at + 1, i - per, j], [at - cols, i, j + per], [at + cols, i, j - per]] as const) {
      const nth = nthOf.get(cellAt);
      if (nth !== undefined && p >= 0 && q >= 0 && p <= per && q <= per) y[nth * size + q * across + p] = value;
    }
  };
  for (const side of [...bySide.keys()].sort((a, b) => b - a)) {
    for (const [at, i, j] of bySide.get(side) ?? []) {
      const base = nthOf.get(at)! * size;
      const of = (p: number, q: number): number => y[base + q * across + p]!;
      for (const [p, q, dp, dq] of [[i, j, 1, 0], [i, j + side, 1, 0], [i, j, 0, 1], [i + side, j, 0, 1]] as const) {
        const [from, to] = [of(p, q), of(p + dp * side, q + dq * side)];
        for (let k = 1; k < side; k += 1) put(at, p + dp * k, q + dq * k, from + ((to - from) * k) / side);
      }
    }
  }

  const vertex = (at: number, i: number, j: number): number => nthOf.get(at)! * size + j * across + i;
  return {
    squaresOf: (at) => squares.get(at) ?? [],
    heightOf: (at, i, j) => y[vertex(at, i, j)]!,
    slopeOf: (at, i, j) => [slopeX[vertex(at, i, j)]!, slopeZ[vertex(at, i, j)]!],
    heightAt: (at, s, t) => {
      const [p, q] = [Math.min(per - 1, Math.floor(s * per)), Math.min(per - 1, Math.floor(t * per))];
      const nth = under[nthOf.get(at)! * per * per + q * per + p]! * 3;
      const list = squares.get(at)!;
      const [i, j, side] = [list[nth]!, list[nth + 1]!, list[nth + 2]!];
      const of = (k: number, l: number): number => y[vertex(at, k, l)]!;
      return folded(of(i, j), of(i + side, j), of(i, j + side), of(i + side, j + side), (s * per - i) / side, (t * per - j) / side);
    },
  };
};
