/**
 * `terrain-ways` — the ground worked level where people have built on it.
 *
 * A way on a hillside climbs along its line but lies level across it, and a
 * house stands in a level yard. Round both the hill is cut and filled: a bank
 * that is gentle beside them and steeper the farther it has to reach, until it
 * meets the land again. The field's cells there are drawn finer
 * (`FineCells`), so there is one ground, not a road laid over another.
 * Pure.
 */
import type { PerformanceMode } from '../domain/performanceTier';
import type { FineCells } from '../renderer/plan/fineCells';
import { WATER_SURFACE_Y } from '../renderer/plan/waterStrip';
import { boxDistance, patchBox, type Box, type GroundPatch } from './groundPatches';
import { fineStepsOf } from './fineSteps';
import type { TerrainField } from './terrainField';

/** What the ground is worked level for. */
export interface LevelGround {
  /** Ways, drives and car parks: level across, climbing along their axis. */
  readonly ways: readonly GroundPatch[];
  readonly yards: readonly LevelYard[];
  /** Hedges, fences and walls round the gardens: level with their house where the hill lets them. */
  readonly edges?: readonly Box[];
}
/** A house and what is laid round it, all at the height of the ground under its middle. */
export interface LevelYard {
  readonly x: number;
  readonly z: number;
  /** Its walls. */
  readonly house: Box;
  /** What is level round it, itself included. */
  readonly boxes: readonly Box[];
}

export interface GradedGround {
  readonly fine: FineCells;
  /** Whether (x, z) is in a yard worked level: what stands there needs no sinking into a slope. */
  readonly onYard: (x: number, z: number) => boolean;
}

/** The ground is worked this far from the bank strip, metres. */
export const GRADE_REACH_M: Record<PerformanceMode, number> = { basic: 80, low: 80, medium: 160, high: 200, 'extra-high': 260, ultra: 320 };
/** It is level this far past a surface's edge, metres. */
const SHOULDER_M = 1.2;
/** A bank's slope where it starts, metres a metre, and how much it steepens for each metre on. */
const BANK_SLOPE = 0.5;
const BANK_STEEPENS = 0.04;
/** Nobody digs or fills deeper than this for a house or a way: a large hall on a steep hill keeps its foundation wall, metres. */
export const WORK_MAX_M = 3;
/** A garden's edge is this far from its house at most, and the ground is level this far to either side of it, metres. */
const GARDEN_REACH_M = 9;
const EDGE_M = 0.8;
/** No bank reaches farther, metres. */
const BANK_REACH_M = 14;
/** A way's height is read along it this often, as the mean over this far round it, metres. */
const READ_STEP_M = 4;
const READ_ROUND_M = 5;
/** Work that moves a cell's ground by less is not worth its triangles, metres. */
export const GRADE_MIN_M = 0.12;
/** From the bank strip's edge or the water, and from a rock face, it comes in over this, metres. */
const EASE_M = 5;
/** On a surface itself its own height outweighs its neighbours' from about this far off, metres. */
const NEAREST_M = 0.5;
/** On the bank strip the land shows where it stands this far over it, and is worked in full from twice that, metres. */
const OVER_BANK_M = 0.4;
/** …from this far off the water, in full {@link WATER_EASE_M} on, metres. */
const WATER_CLEAR_M = 2;
const WATER_EASE_M = 3;
/** Cells worked between two pauses. */
const STEP_CELLS = 40;

interface Feature {
  readonly box: Box;
  /** What must be level before all else: a house's walls, a way's own width. */
  readonly core: Box;
  readonly level: (x: number, z: number) => number;
}

const smooth = (t: number): number => {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
};

/** The height a point gets: as close to `land` as the banks round every level surface let it be. */
const worked = (features: readonly Feature[], x: number, z: number, land: number): number => {
  let low = -Infinity;
  let high = Infinity;
  let sum = 0;
  let weights = 0;
  for (const { box, core, level } of features) {
    const d = Math.max(0, boxDistance(box, x, z) - SHOULDER_M);
    if (d > BANK_REACH_M) continue;
    const y = level(x, z);
    const bank = d * (BANK_SLOPE + BANK_STEEPENS * d);
    low = Math.max(low, y - bank);
    high = Math.min(high, y + bank);
    // Where outlines overlap, the smaller one is the more exact.
    const weight = 1 / ((NEAREST_M + Math.max(0, boxDistance(core, x, z))) ** 3 * (core.halfAlong * core.halfAcross) ** 2);
    sum += weight * y;
    weights += weight;
  }
  // Between two surfaces too close for a bank the ground is nearer the nearer one's height.
  return low > high ? Math.max(high, Math.min(low, sum / weights)) : Math.max(low, Math.min(high, land));
};

const wayFeature = (patch: GroundPatch, landAt: (x: number, z: number) => number): Feature => {
  const box = patchBox(patch);
  const [c, s] = [Math.cos(box.yaw), Math.sin(box.yaw)];
  const n = Math.max(1, Math.ceil((2 * box.halfAlong) / READ_STEP_M));
  const heights = Array.from({ length: n + 1 }, (_, k) => {
    const u = -box.halfAlong + (2 * box.halfAlong * k) / n;
    const [x, z] = [box.x + c * u, box.z + s * u];
    return ([[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const).reduce((sum, [dx, dz]) => sum + landAt(x + dx * READ_ROUND_M, z + dz * READ_ROUND_M), 0) / 5;
  });
  return {
    box,
    core: box,
    level: (x, z) => {
      const u = Math.max(0, Math.min(n, (((x - box.x) * c + (z - box.z) * s + box.halfAlong) / Math.max(1e-6, 2 * box.halfAlong)) * n));
      const k = Math.min(n - 1, Math.floor(u));
      return heights[k]! + (heights[k + 1]! - heights[k]!) * (u - k);
    },
  };
};

const cornersOf = ({ x, z, yaw, halfAlong, halfAcross }: Box): (readonly [number, number])[] => {
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
  return ([[1, 1], [1, -1], [-1, 1], [-1, -1]] as const).map(([i, j]) => [x + i * halfAlong * c - j * halfAcross * s, z + i * halfAlong * s + j * halfAcross * c]);
};

/** Values kept at the field's vertices, read at (x, z). */
const readerOf = ({ originX, originZ, cell, cols, rows }: TerrainField) => (v: ArrayLike<number>, x: number, z: number): number => {
  const u = Math.max(0, Math.min(cols - 1.001, (x - originX) / cell));
  const w = Math.max(0, Math.min(rows - 1.001, (z - originZ) / cell));
  const [i, j] = [Math.floor(u), Math.floor(w)];
  const [s, t, a] = [u - i, w - j, j * cols + i];
  return (v[a]! * (1 - s) + v[a + 1]! * s) * (1 - t) + (v[a + cols]! * (1 - s) + v[a + cols + 1]! * s) * t;
};

/**
 * How far the ground at (x, z) can be worked, 0 to 1: beyond the bank strip,
 * and on it where a steep shore's land covers it.
 */
const shareOf = (field: TerrainField): ((x: number, z: number) => number) => {
  const read = readerOf(field);
  return (x, z) => Math.max(
    smooth(read(field.clearM, x, z) / EASE_M),
    smooth((read(field.overBankM, x, z) - OVER_BANK_M) / OVER_BANK_M) * smooth((read(field.waterM, x, z) - WATER_CLEAR_M) / WATER_EASE_M),
  );
};

/** Whether the ground round (x, z) is worked level on this tier, given a reason to. */
export const workedAt = (field: TerrainField, tier: PerformanceMode): ((x: number, z: number) => boolean) => {
  const [read, share] = [readerOf(field), shareOf(field)];
  return (x, z) => share(x, z) > 0.95 && read(field.clearM, x, z) < GRADE_REACH_M[tier] && field.cliffs.every((f) => f.broken || boxDistance(rockBox(f), x, z) > EASE_M);
};
const rockBox = (f: TerrainField['cliffs'][number]): Box => ({ x: f.x, z: f.z, yaw: -f.yaw, halfAlong: f.length / 2, halfAcross: f.depth / 2 });

/** The ground worked level for `ground`, on land with its cliffs `cut`; null where the land is level enough as it is. In steps, as the layout that asks for it is. */
export function* gradeSteps(field: TerrainField, ground: LevelGround, tier: PerformanceMode, cut: FineCells | null = null): Generator<void, GradedGround | null, void> {
  const { originX, originZ, cell, cols, rows, heights, inside, ceiling, clearM, overBankM } = field;
  const reachM = GRADE_REACH_M[tier];
  const per = fineStepsOf(cell, tier);
  const read = readerOf(field);
  const shareAt = shareOf(field);
  const landAt = (x: number, z: number): number => {
    const land = read(heights, x, z);
    const [u, v] = [(x - originX) / cell, (z - originZ) / cell];
    if (!cut?.cells.has(Math.floor(v) * cols + Math.floor(u))) return land;
    const [i, j] = [Math.floor(u * per), Math.floor(v * per)];
    const [s, t] = [u * per - i, v * per - j];
    return land + (cut.offset(i, j) * (1 - s) + cut.offset(i + 1, j) * s) * (1 - t) + (cut.offset(i, j + 1) * (1 - s) + cut.offset(i + 1, j + 1) * s) * t;
  };
  const near = (box: Box): boolean => {
    const clear = read(clearM, box.x, box.z);
    const half = Math.hypot(box.halfAlong, box.halfAcross);
    return clear < reachM + half;
  };

  const yards = ground.yards.flatMap(({ x, z, house, boxes }): Feature[] => {
    const y = landAt(x, z);
    return boxes.filter(near).map((box, i) => ({ box, core: i === 0 ? house : box, level: () => y }));
  });
  const edges = (ground.edges ?? []).filter(near).flatMap((edge): Feature[] => {
    let house: LevelYard | null = null;
    let least = GARDEN_REACH_M;
    for (const yard of ground.yards) {
      if (Math.abs(yard.x - edge.x) > 60 || Math.abs(yard.z - edge.z) > 60) continue;
      const d = boxDistance(yard.house, edge.x, edge.z);
      if (d < least) [house, least] = [yard, d];
    }
    if (!house) return [];
    const y = landAt(house.x, house.z);
    if (cornersOf(edge).some(([x, z]) => Math.abs(landAt(x, z) - y) > WORK_MAX_M)) return [];
    return [{ box: { ...edge, halfAlong: edge.halfAlong + EDGE_M, halfAcross: edge.halfAcross + EDGE_M }, core: edge, level: () => y }];
  });
  const features = [...yards, ...edges, ...ground.ways.filter((p) => near(patchBox(p))).map((p) => wayFeature(p, landAt))];
  // By the cells a surface and its banks lie on.
  const byCell = new Map<number, Feature[]>();
  for (const f of features) {
    const { box } = f;
    const pad = SHOULDER_M + BANK_REACH_M;
    const [c, s] = [Math.abs(Math.cos(box.yaw)), Math.abs(Math.sin(box.yaw))];
    const [hx, hz] = [c * box.halfAlong + s * box.halfAcross + pad, s * box.halfAlong + c * box.halfAcross + pad];
    for (let r = Math.max(0, Math.floor((box.z - hz - originZ) / cell)); r <= Math.min(rows - 2, Math.floor((box.z + hz - originZ) / cell)); r += 1) {
      for (let q = Math.max(0, Math.floor((box.x - hx - originX) / cell)); q <= Math.min(cols - 2, Math.floor((box.x + hx - originX) / cell)); q += 1) {
        // A long way runs through few of the cells its corners span.
        if (boxDistance(box, originX + (q + 0.5) * cell, originZ + (r + 0.5) * cell) > pad + cell * Math.SQRT1_2) continue;
        const at = r * cols + q;
        const list = byCell.get(at);
        if (list) list.push(f);
        else byCell.set(at, [f]);
      }
    }
  }
  yield;

  const faces = field.cliffs.filter((f) => !f.broken).map(rockBox);
  const open = (at: number): boolean =>
    [at, at + 1, at + cols, at + cols + 1].every((i) => inside[i] === 1) &&
    // By the water only where a steep shore's land shows; elsewhere the land there is kept under the water.
    ([at, at + 1, at + cols, at + cols + 1].some((i) => overBankM[i]! > OVER_BANK_M) || [at, at + 1, at + cols, at + cols + 1].every((i) => ceiling[i] === 0 && clearM[i]! > -cell));
  const lattice = (cols - 1) * per + 1;
  const offsets = new Map<number, number>();
  const cells = new Set<number>();
  let done = 0;
  for (const [at, list] of byCell) {
    if ((done += 1) % STEP_CELLS === 0) yield;
    if (!open(at)) continue;
    const [q, r] = [at % cols, Math.floor(at / cols)];
    const [mx, mz] = [originX + (q + 0.5) * cell, originZ + (r + 0.5) * cell];
    const rock = faces.filter((f) => boxDistance(f, mx, mz) < cell + EASE_M);
    let most = 0;
    for (let j = 0; j <= per; j += 1) for (let i = 0; i <= per; i += 1) {
      const key = (r * per + j) * lattice + q * per + i;
      let offset = offsets.get(key);
      if (offset === undefined) {
        const [x, z] = [originX + ((q * per + i) * cell) / per, originZ + ((r * per + j) * cell) / per];
        const land = landAt(x, z);
        const share = Math.min(shareAt(x, z), ...rock.map((f) => smooth(boxDistance(f, x, z) / EASE_M)));
        offset = share > 0 ? Math.max(Math.max(-WORK_MAX_M, Math.min(WORK_MAX_M, worked(list, x, z, land) - land)) * share, Math.min(0, WATER_SURFACE_Y + 0.4 - land)) : 0;
        offsets.set(key, offset);
      }
      most = Math.max(most, Math.abs(offset));
    }
    if (most > GRADE_MIN_M) cells.add(at);
  }
  if (cells.size === 0) return null;

  // On the rim of the finer cells the ground is the field's: their neighbours draw nothing between two vertices.
  yield;
  const lifts = new Map<number, Float32Array>();
  for (const at of cells) {
    const [q, r] = [at % cols, Math.floor(at / cols)];
    const [west, north, corner] = [cells.has(at - 1), cells.has(at - cols), cells.has(at - cols - 1)];
    const own = new Float32Array(per * per);
    for (let j = 0; j < per; j += 1) for (let i = 0; i < per; i += 1) {
      const rim = (i === 0 && !west) || (j === 0 && !north) || (i === 0 && j === 0 && !corner);
      own[j * per + i] = rim ? 0 : offsets.get((r * per + j) * lattice + q * per + i) ?? 0;
    }
    lifts.set(at, own);
  }
  const offset = (i: number, j: number): number => {
    const [q, r] = [Math.floor(i / per), Math.floor(j / per)];
    return (lifts.get(r * cols + q)?.[(j - r * per) * per + i - q * per] ?? 0) + (cut?.offset(i, j) ?? 0);
  };
  const cellAt = (x: number, z: number): number => Math.floor((z - originZ) / cell) * cols + Math.floor((x - originX) / cell);
  // A yard is level only if the work reaches its corners.
  const yardFeatures = new Set(yards.filter(({ box, level }) => cornersOf(box).every(([x, z]) => Math.abs(landAt(x, z) - level(x, z)) <= WORK_MAX_M)));
  return {
    fine: cut ? { cells: new Set([...cells, ...cut.cells]), per, offset, ...(cut.bare ? { bare: cut.bare } : {}) } : { cells, per, offset },
    onYard: (x, z) => shareAt(x, z) > 0.95 && (byCell.get(cellAt(x, z)) ?? []).some((f) => yardFeatures.has(f) && boxDistance(f.box, x, z) < 0),
  };
}
