/**
 * `terrain-cliffs` — the breaks in the land, drawn finer than its field: a
 * wall of the hill itself, leaning back from the cliff's line to its edge,
 * on which the kit's rock stands (`cliffs.ts`). So the edge is the hill's own
 * line, and the wall passes into the slope at both ends. Pure.
 */
import type { PerformanceMode } from '../domain/performanceTier';
import type { FineCells } from '../renderer/plan/fineCells';
import { CLIFF_LEAN, heightWithCliffs, type CliffPiece } from './cliffs';
import { fineStepsOf } from './fineSteps';
import type { TerrainField } from './terrainField';

/** What a field's cliffs were cut from. */
export interface CliffBreaks {
  /** The heights before. */
  readonly uncut: Float32Array;
  /** 1 where the land is the field's to raise. */
  readonly ours: Uint8Array;
  /** Line by line, as they were cut. */
  readonly lines: readonly (readonly CliffPiece[])[];
}

/** A cell whose ground the field shows this well is not worth its triangles, metres. */
const CUT_MIN_M = 0.15;
/** Cells cut between two pauses. */
const STEP_CELLS = 60;

export function* cutSteps(field: TerrainField, tier: PerformanceMode): Generator<void, FineCells | null, void> {
  const { breaks, originX, originZ, cell, cols, rows, heights, clearM, inside } = field;
  if (!breaks) return null;
  const { uncut, ours, lines } = breaks;
  const per = fineStepsOf(cell, tier);
  const lattice = (cols - 1) * per + 1;
  // The pieces near each cell their walls stand on, line by line.
  const near = new Map<number, Map<number, CliffPiece[]>>();
  for (const [k, pieces] of lines.entries()) {
    for (const piece of pieces) {
      const { a, b, normal, ends: [from, to] } = piece;
      const wall = CLIFF_LEAN * Math.max(from.high - from.low, to.high - to.low);
      const [cx, cz] = [(a[0] + b[0]) / 2 - (normal[0] * wall) / 2, (a[1] + b[1]) / 2 - (normal[1] * wall) / 2];
      const reach = Math.hypot(b[0] - a[0], b[1] - a[1], wall) / 2 + cell * 1.5;
      for (let r = Math.max(0, Math.floor((cz - reach - originZ) / cell)); r <= Math.min(rows - 2, Math.floor((cz + reach - originZ) / cell)); r += 1) {
        for (let c = Math.max(0, Math.floor((cx - reach - originX) / cell)); c <= Math.min(cols - 2, Math.floor((cx + reach - originX) / cell)); c += 1) {
          const at = r * cols + c;
          const byLine = near.get(at) ?? new Map<number, CliffPiece[]>();
          near.set(at, byLine);
          byLine.set(k, [...(byLine.get(k) ?? []), piece]);
        }
      }
    }
  }
  yield;

  const between = (v: ArrayLike<number>, at: number, s: number, t: number): number =>
    (v[at]! * (1 - s) + v[at + 1]! * s) * (1 - t) + (v[at + cols]! * (1 - s) + v[at + cols + 1]! * s) * t;
  const lifts = new Map<number, number>();
  const cells = new Set<number>();
  let done = 0;
  for (const [at, byLine] of near) {
    if ((done += 1) % STEP_CELLS === 0) yield;
    if ([at, at + 1, at + cols, at + cols + 1].some((i) => inside[i] === 0)) continue;
    const [c, r] = [at % cols, Math.floor(at / cols)];
    let most = 0;
    for (let j = 0; j <= per; j += 1) for (let i = 0; i <= per; i += 1) {
      const key = (r * per + j) * lattice + c * per + i;
      let lift = lifts.get(key);
      if (lift === undefined) {
        const [s, t] = [i / per, j / per];
        const [x, z] = [originX + (c + s) * cell, originZ + (r + t) * cell];
        const land = between(uncut, at, s, t);
        let y = land;
        for (const pieces of byLine.values()) y = heightWithCliffs(pieces, x, z, y);
        // On the bank strip the land only ever rises.
        if (between(clearM, at, s, t) < 0) y = Math.max(y, land);
        lift = (y - between(heights, at, s, t)) * between(ours, at, s, t);
        lifts.set(key, lift);
      }
      most = Math.max(most, Math.abs(lift));
    }
    if (most > CUT_MIN_M) cells.add(at);
  }
  if (cells.size === 0) return null;

  const offset = (i: number, j: number): number => {
    const [c, r] = [Math.floor(i / per), Math.floor(j / per)];
    const at = r * cols + c;
    // On the rim it is the field's: the cells beside draw nothing between two vertices.
    const [alongX, alongZ] = [i === c * per, j === r * per];
    if (!cells.has(at)) return 0;
    if ((alongX && !cells.has(at - 1)) || (alongZ && !cells.has(at - cols)) || (alongX && alongZ && !cells.has(at - cols - 1))) return 0;
    return lifts.get(j * lattice + i) ?? 0;
  };
  return { cells, per, offset, bare: cells };
}
