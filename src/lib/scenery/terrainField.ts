/**
 * `terrain-heightmap` — the land beyond the bank as one height field: the
 * elevation grid (#762), joined to the bank strip's outer edge, held under
 * the water wherever water is drawn, and nowhere raised by the grid's noise.
 *
 * Pure. `renderer/plan/terrainMesh.ts` turns it into triangles.
 */
import { LANDSCAPE_REACH_M } from '../adapters/landscapeArea';
import type { ElevationGrid, ScenePoint } from '../adapters/landscapeService';
import type { PerformanceMode } from '../domain/performanceTier';
import { BANK_LIFT_METRES, BANK_SUNK_METRES } from '../renderer/plan/bankStrip';
import { LAKE_SHORE_WIDTH_METRES } from '../renderer/plan/lakeShore';
import { GROUND_HAZE_END_M } from '../renderer/plan/groundPlane';
import { TERRAIN_TILE_CELLS, type HeightField } from '../renderer/plan/terrainMesh';
import { WATER_SURFACE_Y } from '../renderer/plan/waterStrip';
import type { CliffBreaks } from './cliffCut';
import { cliffFaces, cliffPieces, heightWithCliffs, type CliffFace, type CliffLine, type CliffPiece } from './cliffs';
import { visitNearSegments } from './courseIndex';
import { BANK_STRIP_METRES } from './bankFooting';
import { shoreRocks } from './shoreRocks';
import { bankSurfaceY, type CourseShore } from './terrainShore';

/** The field's finest cell, metres: half a 30 m grid's step. */
export const TERRAIN_CELL_M = 16;
/** A field with more vertices on known land than this, or more in all than the second number, takes cells twice as wide. */
export const TERRAIN_MAX_VERTICES = [480_000, 3_000_000] as const;
/** From the bank's outer edge the land passes from the bank's height to the map's over this, metres. */
export const TERRAIN_BLEND_M = 100;
/** Under the bank strip the mesh lies this far below it, so the strip is what shows. */
export const TERRAIN_UNDER_BANK_M = 0.3;
/** Under the bank strip the mesh strays no further than this on any tier, metres: it must not show through. */
const UNDER_BANK_TOLERANCE_M = 0.2;
/** On the water's rim the mesh lies this far below its surface. */
const UNDER_WATER_M = 0.05;
/** Land this low over the water is taken as level with it, and is itself again from the second height, metres. */
export const TERRAIN_LEVEL_M = [1, 7] as const;
/**
 * How far the mesh may stray from the field at the bank, metres, by tier; it
 * widens by as much again every {@link TOLERANCE_DOUBLES_M} further out.
 */
export const TERRAIN_TOLERANCE_M: Record<PerformanceMode, number> = {
  basic: 0.8,
  low: 0.6,
  medium: 0.4,
  high: 0.25,
  'extra-high': 0.2,
  ultra: 0.15,
};
export const TOLERANCE_DOUBLES_M = 150;

/**
 * A shore whose land rises this steeply over its first {@link STEEP_READ_M}
 * is a steep one, wholly from the second slope: there the mesh runs straight
 * into the water, over the bank strip and past the strip's height cap.
 */
export const STEEP_SLOPE = [0.22, 0.38] as const;
const STEEP_READ_M = 80;
/** A steep shore keeps to one line this far up from the water, then passes to the map's height over the second length, metres. */
const STEEP_LINE_M = [30, 60] as const;
/** That line leaves the water this far in from the shore, metres: the strip's own edge shows before it. */
const STEEP_FOOT_M = 2;
/** Past the land cover's reach, land lower than this over the water, metres, is taken to be the sea. */
const SEA_LEVEL_M = 0.3;

export interface TerrainLake {
  readonly outer: readonly { readonly x: number; readonly z: number }[];
  readonly holes: readonly (readonly { readonly x: number; readonly z: number }[])[];
}

export interface TerrainFieldInput {
  readonly grid: ElevationGrid;
  readonly shore: CourseShore;
  /** Lakes drawn as water. */
  readonly lakes: readonly TerrainLake[];
  /** Whether (x, z) is open sea on the map. */
  readonly sea?: ((x: number, z: number) => boolean) | undefined;
  /** `terrain-cliffs` — the map's cliffs. */
  readonly cliffs?: readonly CliffLine[] | undefined;
  readonly tier: PerformanceMode;
  /** How far from the eye the land is drawn, metres; the ground's own haze without it. */
  readonly reachM?: number | undefined;
  /** World y of the treeline. */
  readonly treelineY?: number | undefined;
}

export interface TerrainField extends HeightField {
  /** Metres from each vertex to the ground the bank strips and a lake's shore band draw, below 0 on it. */
  readonly clearM: Float32Array;
  /** Metres each vertex stands over the bank strip beside the course: on a steep shore the land is what shows there. 0 elsewhere. */
  readonly overBankM: Float32Array;
  /** Metres from each vertex to the water. */
  readonly waterM: Float32Array;
  /** `terrain-cliffs` — what the cliffs were cut from, to cut them finer (`cliffCut.ts`). */
  readonly breaks: CliffBreaks | null;
  readonly cliffs: readonly CliffFace[];
}

const smooth = (t: number): number => {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Next to known land a gap is filled this many points deep with care; further in, only so that no query meets a hole. */
const FILL_RINGS = 4;

/**
 * The grid with every gap filled from its neighbours, so no query near its
 * rim meets a hole. `rimOnly`: just the first {@link FILL_RINGS} points.
 */
export const filled = (grid: Pick<ElevationGrid, 'heights' | 'cols' | 'rows'>, rimOnly = false): Float32Array => {
  const { cols } = grid;
  const h = Float32Array.from(grid.heights);
  const n = h.length;
  /** The mean of the known ones among the points beside it; NaN with none. */
  const around = (i: number): number => {
    const c = i % cols;
    let sum = 0;
    let known = 0;
    for (let k = 0; k < 4; k += 1) {
      const v = k === 0 ? (c > 0 ? h[i - 1]! : NaN) : k === 1 ? (c < cols - 1 ? h[i + 1]! : NaN) : k === 2 ? (i >= cols ? h[i - cols]! : NaN) : i + cols < n ? h[i + cols]! : NaN;
      if (v !== v) continue;
      sum += v;
      known += 1;
    }
    return known > 0 ? sum / known : NaN;
  };
  let ring: number[] = [];
  for (let i = 0; i < n; i += 1) if (h[i] !== h[i] && around(i) === around(i)) ring.push(i);
  for (let k = 0; k < FILL_RINGS && ring.length > 0; k += 1) {
    const means = ring.map(around);
    ring.forEach((i, m) => {
      h[i] = means[m]!;
    });
    const next = new Set<number>();
    for (const i of ring) {
      const c = i % cols;
      for (const o of [c > 0 ? i - 1 : -1, c < cols - 1 ? i + 1 : -1, i - cols, i + cols]) if (o >= 0 && o < n && h[o] !== h[o]) next.add(o);
    }
    ring = [...next];
  }
  if (rimOnly || ring.length === 0) return h;
  // One sweep down and one back reach every point there is.
  for (let i = 0; i < n; i += 1) if (h[i] !== h[i]) h[i] = around(i);
  for (let i = n - 1; i >= 0; i -= 1) if (h[i] !== h[i]) h[i] = around(i);
  return h;
};

/**
 * The land's height between the grid's points as a cubic B-spline: smooth in
 * slope, never above the highest point round it or below the lowest.
 */
export const smoothHeights = (grid: ElevationGrid, rimOnly = false): ((x: number, z: number) => number) => {
  const { cols, rows, originX, originZ, stepX, stepZ } = grid;
  const h = filled(grid, rimOnly);
  const weights = (t: number): readonly [number, number, number, number] => {
    const u = 1 - t;
    return [(u * u * u) / 6, (3 * t * t * t - 6 * t * t + 4) / 6, (3 * u * u * u - 6 * u * u + 4) / 6, (t * t * t) / 6];
  };
  const within = (i: number, n: number): number => Math.max(0, Math.min(n - 1, i));
  return (x, z) => {
    const fc = within((x - originX) / stepX, cols);
    const fr = within((z - originZ) / stepZ, rows);
    const c = Math.floor(fc);
    const r = Math.floor(fr);
    const wc = weights(fc - c);
    const wr = weights(fr - r);
    let sum = 0;
    for (let j = 0; j < 4; j += 1) {
      const row = within(r + j - 1, rows) * cols;
      for (let i = 0; i < 4; i += 1) sum += wr[j]! * wc[i]! * h[row + within(c + i - 1, cols)]!;
    }
    return sum;
  };
};

/** The finer grid passes into the coarser one over this many of its own cells. */
const NEAR_FADE_CELLS = 6;

/** How far each point lies inside the grid's known part, 0 at its rim to 1 from {@link NEAR_FADE_CELLS} in. */
const knownDepth = (grid: ElevationGrid): Float32Array => {
  const { cols, rows, heights } = grid;
  const depth = new Float32Array(cols * rows);
  const at = (c: number, r: number): number => (c < 0 || r < 0 || c >= cols || r >= rows ? 0 : depth[r * cols + c]!);
  for (let i = 0; i < depth.length; i += 1) {
    if (!Number.isFinite(heights[i]!)) continue;
    const c = i % cols;
    const r = Math.floor(i / cols);
    depth[i] = 1 + Math.min(at(c - 1, r), at(c - 1, r - 1), at(c, r - 1), at(c + 1, r - 1));
  }
  for (let i = depth.length - 1; i >= 0; i -= 1) {
    const c = i % cols;
    const r = Math.floor(i / cols);
    depth[i] = Math.min(depth[i]!, 1 + Math.min(at(c + 1, r), at(c + 1, r + 1), at(c, r + 1), at(c - 1, r + 1)));
  }
  return depth.map((d) => Math.min(1, Math.max(0, d - 2) / NEAR_FADE_CELLS));
};

type HeightAt = (x: number, z: number) => number;

/**
 * The map's height at a point: the fine grid's where it has one, passing
 * into the coarse grid's at its rim. A step a grid. `inner`: a grid inside
 * another, read only where it knows the land.
 */
function* mapHeightSteps(grid: ElevationGrid, inner = false): Generator<void, HeightAt, void> {
  const far = smoothHeights(grid, inner);
  const { near } = grid;
  if (!near) return far;
  yield;
  const fine = yield* mapHeightSteps(near, true);
  yield;
  const share = smoothHeights({ ...near, heights: knownDepth(near) });
  const { originX, originZ, stepX, stepZ, cols, rows } = near;
  return (x, z) => {
    const c = (x - originX) / stepX;
    const r = (z - originZ) / stepZ;
    if (c < 0 || r < 0 || c > cols - 1 || r > rows - 1) return far(x, z);
    const s = share(x, z);
    return s <= 0 ? far(x, z) : mix(far(x, z), fine(x, z), Math.min(1, s));
  };
}

export const mapHeights = (grid: ElevationGrid): HeightAt => finish(mapHeightSteps(grid));

/** The map's height over the water as the scene takes it: a few metres of noise beside the water are level land. */
export const landHeight = (h: number): number => (h > 0 ? h * smooth((h - TERRAIN_LEVEL_M[0]) / (TERRAIN_LEVEL_M[1] - TERRAIN_LEVEL_M[0])) : 0);

interface Raster {
  readonly originX: number;
  readonly originZ: number;
  readonly cell: number;
  readonly cols: number;
  readonly rows: number;
}

/** The field's raster: whole tiles over all the known land. */
const rasterFor = (grid: ElevationGrid): Raster | null => {
  let known = 0;
  let c0 = Infinity;
  let c1 = -Infinity;
  let r0 = Infinity;
  let r1 = -Infinity;
  grid.heights.forEach((h, i) => {
    if (!Number.isFinite(h)) return;
    known += Math.abs(grid.stepX * grid.stepZ);
    const c = i % grid.cols;
    const r = Math.floor(i / grid.cols);
    c0 = Math.min(c0, c);
    c1 = Math.max(c1, c);
    r0 = Math.min(r0, r);
    r1 = Math.max(r1, r);
  });
  if (!(c1 > c0 && r1 > r0)) return null;
  const xs = [grid.originX + c0 * grid.stepX, grid.originX + c1 * grid.stepX];
  const zs = [grid.originZ + r0 * grid.stepZ, grid.originZ + r1 * grid.stepZ];
  const minX = Math.min(...xs);
  const minZ = Math.min(...zs);
  for (let cell = TERRAIN_CELL_M; ; cell *= 2) {
    const span = cell * TERRAIN_TILE_CELLS;
    const cols = Math.ceil((Math.max(...xs) - minX) / span) * TERRAIN_TILE_CELLS + 1;
    const rows = Math.ceil((Math.max(...zs) - minZ) / span) * TERRAIN_TILE_CELLS + 1;
    if (known / cell ** 2 <= TERRAIN_MAX_VERTICES[0] && cols * rows <= TERRAIN_MAX_VERTICES[1]) return { originX: minX, originZ: minZ, cell, cols, rows };
  }
};

/** Spreading a distance is cheap: this many vertices a step. */
const SPREAD_VERTICES = 200_000;

/** Spreads distances over the raster from the vertices that have one: near enough (a few percent) far out. */
function* spread({ cols, rows, cell }: Raster, d: Float32Array): Generator<void, void, void> {
  const diagonal = cell * Math.SQRT2;
  const relax = (i: number, c: number, r: number, dc: number, dr: number, step: number): void => {
    const cc = c + dc;
    const rr = r + dr;
    if (cc < 0 || cc >= cols || rr < 0 || rr >= rows) return;
    const v = d[rr * cols + cc]! + step;
    if (v < d[i]!) d[i] = v;
  };
  const stride = Math.max(1, Math.floor(SPREAD_VERTICES / cols));
  for (let r = 0; r < rows; r += 1) {
    if (r % stride === stride - 1) yield;
    for (let c = 0; c < cols; c += 1) {
      const i = r * cols + c;
      relax(i, c, r, -1, 0, cell);
      relax(i, c, r, 0, -1, cell);
      relax(i, c, r, -1, -1, diagonal);
      relax(i, c, r, 1, -1, diagonal);
    }
  }
  for (let r = rows - 1; r >= 0; r -= 1) {
    if (r % stride === stride - 1) yield;
    for (let c = cols - 1; c >= 0; c -= 1) {
      const i = r * cols + c;
      relax(i, c, r, 1, 0, cell);
      relax(i, c, r, 0, 1, cell);
      relax(i, c, r, 1, 1, diagonal);
      relax(i, c, r, -1, 1, diagonal);
    }
  }
}

/** Calls `visit` for every raster vertex within `reach` of the line, once each. */
const verticesNear = (raster: Raster, line: readonly ScenePoint[], reach: number, visit: (i: number, x: number, z: number) => void, seen = new Uint8Array(raster.cols * raster.rows)): void => {
  const { originX, originZ, cell, cols, rows } = raster;
  let fromX = Infinity;
  let fromZ = Infinity;
  const stride = reach / 2;
  const box = (x: number, z: number): void => {
    const r = reach + stride;
    for (let j = Math.max(0, Math.ceil((z - r - originZ) / cell)); j <= Math.min(rows - 1, Math.floor((z + r - originZ) / cell)); j += 1) {
      for (let i = Math.max(0, Math.ceil((x - r - originX) / cell)); i <= Math.min(cols - 1, Math.floor((x + r - originX) / cell)); i += 1) {
        const k = j * cols + i;
        if (seen[k] === 1) continue;
        seen[k] = 1;
        visit(k, originX + i * cell, originZ + j * cell);
      }
    }
  };
  line.forEach(([x, z], k) => {
    const before = line[k - 1] ?? [x, z];
    // A long straight has few points: step along it.
    const pieces = Math.max(1, Math.ceil(Math.hypot(x - before[0], z - before[1]) / stride));
    for (let p = 1; p <= pieces; p += 1) {
      const px = mix(before[0], x, p / pieces);
      const pz = mix(before[1], z, p / pieces);
      if (Math.hypot(px - fromX, pz - fromZ) < stride && k < line.length - 1) continue;
      fromX = px;
      fromZ = pz;
      box(px, pz);
    }
  });
};

const segmentDistance = (ring: readonly ScenePoint[], x: number, z: number): number => {
  let best = Infinity;
  visitNearSegments(ring, x, z, (k) => {
    const [ax, az] = ring[k]!;
    const [bx, bz] = ring[Math.min(k + 1, ring.length - 1)]!;
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2)) : 0;
    best = Math.min(best, Math.hypot(x - ax - t * dx, z - az - t * dz));
    return best;
  });
  return best;
};

/** Turns `wet` over for every vertex inside the ring: an outline, then its islands. */
const flipInside = ({ originX, originZ, cell, cols, rows }: Raster, ring: readonly ScenePoint[], wet: Uint8Array): void => {
  for (let r = 0; r < rows; r += 1) {
    const z = originZ + r * cell;
    const cuts: number[] = [];
    for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
      const [xa, za] = ring[a]!;
      const [xb, zb] = ring[b]!;
      if (za > z !== zb > z) cuts.push(xa + ((z - za) * (xb - xa)) / (zb - za));
    }
    cuts.sort((p, q) => p - q);
    for (let k = 0; k + 1 < cuts.length; k += 2) {
      const from = Math.max(0, Math.ceil((cuts[k]! - originX) / cell));
      const to = Math.min(cols - 1, Math.floor((cuts[k + 1]! - originX) / cell));
      for (let c = from; c <= to; c += 1) wet[r * cols + c] = 1 - wet[r * cols + c]!;
    }
  }
};

/** From a drawn lake's shore band the land rises over this, metres. */
const LAKE_BLEND_M = 80;
/** The bank is measured exactly this far out from the course; beyond, distances only set the detail. */
const EXACT_M = BANK_STRIP_METRES + TERRAIN_BLEND_M + 60;
/** …where the water is no wider than this each side, metres; a broader reach is measured further out, in steps of so much. */
const EXACT_WIDTH_M = 60;
const EXACT_WIDTH_STEP_M = 150;

/** Every vertex the bank is measured at: out to the far shore of a broad reach, and no further than needed by a narrow one. */
const verticesByShore = (raster: Raster, { points, halfWidths }: CourseShore): number[] => {
  const near: number[] = [];
  const seen = new Uint8Array(raster.cols * raster.rows);
  const extraAt = (k: number): number => Math.ceil(Math.max(0, halfWidths[k]! - EXACT_WIDTH_M) / EXACT_WIDTH_STEP_M) * EXACT_WIDTH_STEP_M;
  for (let from = 0; from < points.length; ) {
    let to = from + 1;
    while (to < points.length && extraAt(to) === extraAt(from)) to += 1;
    // A row over either end, so two stretches meet.
    verticesNear(raster, points.slice(Math.max(0, from - 1), to + 1), EXACT_M + EXACT_WIDTH_M + extraAt(from), (i) => near.push(i), seen);
    from = to;
  }
  return near;
};

/** The dear work over the vertices is handed out this many at a time. */
const STEP_VERTICES = 4000;

/** Metres from every vertex to the nearest lake's shore (negative on it) or the sea; Infinity far from all. */
function* lakeDistances(raster: Raster, lakes: readonly TerrainLake[], sea: TerrainFieldInput['sea']): Generator<void, Float32Array, void> {
  const { cols, rows, cell, originX, originZ } = raster;
  const out = new Float32Array(cols * rows).fill(Infinity);
  const wet = new Uint8Array(cols * rows);
  for (const lake of lakes) {
    const rings = [lake.outer, ...lake.holes].map((ring): ScenePoint[] => {
      const open = ring.map((p): ScenePoint => [p.x, p.z]);
      const [first] = open;
      return first ? [...open, first] : open;
    });
    const here = new Uint8Array(cols * rows);
    for (const ring of rings) {
      flipInside(raster, ring, here);
      const near: number[] = [];
      verticesNear(raster, ring, LAKE_SHORE_WIDTH_METRES + LAKE_BLEND_M, (i) => near.push(i));
      for (const [done, i] of near.entries()) {
        if (done % STEP_VERTICES === STEP_VERTICES - 1) yield;
        out[i] = Math.min(out[i]!, segmentDistance(ring, originX + (i % cols) * cell, originZ + Math.floor(i / cols) * cell));
      }
    }
    here.forEach((w, i) => {
      if (w === 1) wet[i] = 1;
    });
  }
  wet.forEach((w, i) => {
    if (w === 1) out[i] = -Math.min(out[i]!, 1e4);
  });
  if (sea) {
    const toSea = new Float32Array(cols * rows).fill(Infinity);
    let any = false;
    for (let i = 0; i < toSea.length; i += 1) {
      if (!sea(originX + (i % cols) * cell, originZ + Math.floor(i / cols) * cell)) continue;
      toSea[i] = 0;
      any = true;
    }
    if (any) {
      yield* spread(raster, toSea);
      toSea.forEach((d, i) => {
        if (d === 0) out[i] = -1;
        else if (d < out[i]!) out[i] = d;
      });
    }
  }
  return out;
}

/** Beside a cliff the mesh keeps to the field this closely, metres. */
const CLIFF_TOLERANCE_M = 0.2;
const CLIFF_REACH_M = 100;
/**
 * Rock stands no nearer the course's shore, metres: the water's edge and its
 * plants are the bank strip's.
 */
export const CLIFF_SHORE_M = 15;

/** The raster cell a point lies in. */
const cellOf = ({ originX, originZ, cell, cols, rows }: Raster) => (x: number, z: number): { c: number; r: number } => ({
  c: Math.max(0, Math.min(cols - 2, Math.floor((x - originX) / cell))),
  r: Math.max(0, Math.min(rows - 2, Math.floor((z - originZ) / cell))),
});

/** A value given at every vertex, between them. */
const reader = (raster: Raster) => {
  const { originX, originZ, cell, cols } = raster;
  const at = cellOf(raster);
  return (from: Float32Array, x: number, z: number): number => {
    const { c, r } = at(x, z);
    const u = Math.max(0, Math.min(1, (x - originX) / cell - c));
    const v = Math.max(0, Math.min(1, (z - originZ) / cell - r));
    const i = r * cols + c;
    return mix(mix(from[i]!, from[i + 1]!, u), mix(from[i + cols]!, from[i + cols + 1]!, u), v);
  };
};

/** The outlines of the course's own water, a point a row, and of the lakes. */
const shoreLines = (shore: CourseShore, lakes: readonly TerrainLake[]): ScenePoint[][] => {
  const sides = [-1, 1].map((side) =>
    shore.points.flatMap(([x, z], k): ScenePoint[] => {
      const [ax, az] = shore.points[Math.max(0, k - 1)]!;
      const [bx, bz] = shore.points[Math.min(shore.points.length - 1, k + 1)]!;
      const len = Math.hypot(bx - ax, bz - az);
      if (len === 0) return [];
      const [px, pz] = [(-(bz - az) / len) * side, ((bx - ax) / len) * side];
      const edge = 1 - shore.at(x + px, z + pz).shoreM;
      return [[x + px * edge, z + pz * edge]];
    }),
  );
  return [...sides, ...lakes.flatMap(({ outer, holes }) => [outer, ...holes].map((ring) => [...ring, ...ring.slice(0, 1)].map((p): ScenePoint => [p.x, p.z])))];
};

/** Breaks the heights along the map's cliffs, in place, and gives the rock that stands there. */
const breakAtCliffs = (
  raster: Raster,
  lines: readonly CliffLine[],
  heights: Float32Array,
  tolerance: Float32Array,
  /** Whether the land at a vertex is this field's to raise. */
  ours: (i: number) => boolean,
  /** Metres to the course's shore, and to a lake's. */
  course: Float32Array,
  lake: Float32Array,
): { readonly faces: CliffFace[]; readonly breaks: CliffBreaks | null } => {
  const { cols } = raster;
  const at = cellOf(raster);
  const land = Float32Array.from(heights);
  const read = reader(raster);
  // Read across the water a cliff stands on the shore, not on the river bed.
  const heightAt = (x: number, z: number): number => Math.max(WATER_SURFACE_Y, read(land, x, z));
  const isDry = (x: number, z: number): boolean => {
    const { c, r } = at(x, z);
    const i = r * cols + c;
    return read(course, x, z) > CLIFF_SHORE_M && [i, i + 1, i + cols, i + cols + 1].every((k) => lake[k]! > BANK_STRIP_METRES);
  };
  const cut = lines.flatMap((line): CliffPiece[][] => {
    const pieces = cliffPieces([line], heightAt, isDry);
    if (pieces.length === 0) return [];
    verticesNear(raster, line.points, CLIFF_REACH_M, (i, x, z) => {
      if (!ours(i)) return;
      // Under the bank strip the land only ever rises: before the cliff the strip is the ground.
      const y = Math.max(heightWithCliffs(pieces, x, z, heights[i]!), course[i]! < BANK_STRIP_METRES ? heights[i]! : -Infinity);
      if (y === heights[i]) return;
      heights[i] = y;
      tolerance[i] = Math.min(tolerance[i]!, CLIFF_TOLERANCE_M);
    });
    return [pieces];
  });
  if (cut.length === 0) return { faces: [], breaks: null };
  return { faces: cut.flatMap((pieces) => cliffFaces(pieces)), breaks: { uncut: land, ours: Uint8Array.from(heights, (_, i) => (ours(i) ? 1 : 0)), lines: cut } };
};

/** Runs a stepped plan to its end in one go. */
export const finish = <T>(steps: Generator<void, T, void>): T => {
  let next = steps.next();
  while (next.done !== true) next = steps.next();
  return next.value;
};

/** 1 at every vertex of a tile that is drawn at all. */
const drawnVertices = ({ cols, rows }: Raster, inside: Uint8Array): Uint8Array => {
  const out = new Uint8Array(cols * rows);
  const T = TERRAIN_TILE_CELLS;
  for (let r = 0; r + T < rows; r += T) {
    for (let c = 0; c + T < cols; c += T) {
      let any = false;
      for (let j = 0; j <= T && !any; j += 1) any = inside.subarray((r + j) * cols + c, (r + j) * cols + c + T + 1).includes(1);
      for (let j = 0; j <= T && any; j += 1) out.fill(1, (r + j) * cols + c, (r + j) * cols + c + T + 1);
    }
  }
  return out;
};

interface SteepShore {
  /** Metres up for each metre in from the water. */
  readonly slope: number;
  /** 0 a gentle shore, 1 a steep one. */
  readonly share: number;
}

/** How steeply the land by a vertex leaves its nearest water; null on a gentle shore, or where the water is too narrow for the raster. */
const steepShores = (raster: Raster, waterM: Float32Array, mapHeight: (x: number, z: number) => number) => (i: number, x: number, z: number): SteepShore | null => {
  const { originX, originZ, cell, cols, rows } = raster;
  const c = i % cols;
  const r = Math.floor(i / cols);
  if (c < 1 || r < 1 || c > cols - 2 || r > rows - 2) return null;
  const dx = waterM[i + 1]! - waterM[i - 1]!;
  const dz = waterM[i + cols]! - waterM[i - cols]!;
  const len = Math.hypot(dx, dz);
  if (!(len > cell * 0.5 && len < cell * 3)) return null;
  const [gx, gz] = [dx / len, dz / len];
  const w = waterM[i]!;
  // Past the shore there must be water enough for the line to come down into.
  const back = w + cell * 1.5;
  const bc = Math.round((x - gx * back - originX) / cell);
  const br = Math.round((z - gz * back - originZ) / cell);
  if (bc < 0 || br < 0 || bc >= cols || br >= rows || waterM[br * cols + bc]! > -cell * 0.5) return null;
  const read = (along: number): number => landHeight(mapHeight(x + gx * (STEEP_READ_M - w) - gz * along, z + gz * (STEEP_READ_M - w) + gx * along));
  const slope = (read(0) + read(-STEEP_READ_M / 2) + read(STEEP_READ_M / 2)) / 3 / STEEP_READ_M;
  const share = smooth((slope - STEEP_SLOPE[0]) / (STEEP_SLOPE[1] - STEEP_SLOPE[0]));
  return share > 0 ? { slope, share } : null;
};

/**
 * The land round a course as a height field; null where the grid knows too
 * little to draw any. In steps, as the layout that asks for it is.
 */
export function* terrainFieldSteps({ grid, shore, lakes, sea, cliffs, tier, reachM = GROUND_HAZE_END_M, treelineY = 1e4 }: TerrainFieldInput): Generator<void, TerrainField | null, void> {
  const raster = rasterFor(grid);
  if (!raster) return null;
  const { cols, rows, cell, originX, originZ } = raster;
  const n = cols * rows;
  const mapHeight = yield* mapHeightSteps(grid);
  yield;

  // The bank and the land it passes into, measured exactly along the course.
  const course = new Float32Array(n).fill(Infinity);
  const bank = new Float32Array(n);
  const near = verticesByShore(raster, shore);
  yield;
  for (const [done, i] of near.entries()) {
    if (done % STEP_VERTICES === STEP_VERTICES - 1) yield;
    const s = shore.at(originX + (i % cols) * cell, originZ + Math.floor(i / cols) * cell);
    course[i] = s.shoreM;
    bank[i] = bankSurfaceY(s);
  }
  yield;
  const known = Float32Array.from(course);
  // Beyond what was measured it is the way from the shore. The depth of a broad reach says nothing of the land by a narrow one.
  for (let i = 0; i < n; i += 1) course[i] = Math.max(0, course[i]!);
  yield* spread(raster, course);
  for (let i = 0; i < n; i += 1) if (Number.isFinite(known[i]!)) course[i] = known[i]!;
  yield;
  const lake = yield* lakeDistances(raster, lakes, sea);
  yield;

  const heights = new Float32Array(n);
  const inside = new Uint8Array(n);
  const tolerance = new Float32Array(n);
  const ceiling = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const gc = Math.round((originX + (i % cols) * cell - grid.originX) / grid.stepX);
    const gr = Math.round((originZ + Math.floor(i / cols) * cell - grid.originZ) / grid.stepZ);
    inside[i] = gc >= 0 && gr >= 0 && gc < grid.cols && gr < grid.rows && Number.isFinite(grid.heights[gr * grid.cols + gc]!) ? 1 : 0;
  }
  yield;
  const drawn = drawnVertices(raster, inside);
  const waterM = course.map((d, i) => Math.min(d, lake[i]!));
  const steepAt = steepShores(raster, waterM, mapHeight);
  yield;
  // Every corner of a cell the water touches is kept under it.
  const rim = cell * 1.5;
  const underWater = WATER_SURFACE_Y - UNDER_WATER_M;
  const nearTolerance = TERRAIN_TOLERANCE_M[tier];
  let done = 0;
  for (let i = 0; i < n; i += 1) {
    if (drawn[i] === 0) continue;
    if ((done += 1) % (4 * STEP_VERTICES) === 0) yield;
    const x = originX + (i % cols) * cell;
    const z = originZ + Math.floor(i / cols) * cell;
    const d = course[i]!;
    const l = lake[i]!;
    const map = mapHeight(x, z);
    const land = WATER_SURFACE_Y + BANK_LIFT_METRES + landHeight(map);
    let y = land;
    if (Number.isFinite(known[i]!)) {
      y = d < BANK_STRIP_METRES
        ? bank[i]! - TERRAIN_UNDER_BANK_M * Math.min(1, (BANK_STRIP_METRES - d) / 20)
        : mix(bank[i]!, y, smooth((d - BANK_STRIP_METRES) / TERRAIN_BLEND_M));
    }
    if (l < LAKE_SHORE_WIDTH_METRES + LAKE_BLEND_M) y = mix(WATER_SURFACE_Y + BANK_LIFT_METRES, y, smooth((l - LAKE_SHORE_WIDTH_METRES) / LAKE_BLEND_M));
    // The lake's own shore band is drawn at this height: stay below it.
    if (l > 0 && l < LAKE_SHORE_WIDTH_METRES) y -= TERRAIN_UNDER_BANK_M * smooth((LAKE_SHORE_WIDTH_METRES - l) / 10);
    const water = waterM[i]!;
    const steep = water < BANK_STRIP_METRES + TERRAIN_BLEND_M ? steepAt(i, x, z) : null;
    // One line from under the water up the shore: it crosses the surface on the land's side.
    const line = steep ? underWater + steep.slope * (water - STEEP_FOOT_M) : 0;
    if (water < rim) {
      ceiling[i] = 1;
      y = water < 0 ? WATER_SURFACE_Y - BANK_SUNK_METRES : Math.min(y, underWater);
      if (steep) y = water < 0 ? Math.min(y, underWater + (line - underWater) * steep.share) : underWater + (line - underWater) * steep.share;
    } else if (steep) {
      y = mix(y, mix(line, land, smooth((water - STEEP_LINE_M[0]) / STEEP_LINE_M[1])), steep.share);
    } else if (d > LANDSCAPE_REACH_M && map < SEA_LEVEL_M) {
      ceiling[i] = 1;
      y = WATER_SURFACE_Y - BANK_SUNK_METRES;
    }
    heights[i] = y;
    tolerance[i] = Math.min(d, l) < BANK_STRIP_METRES ? Math.min(nearTolerance, UNDER_BANK_TOLERANCE_M) : nearTolerance * (1 + Math.max(0, d) / TOLERANCE_DOUBLES_M);
  }
  yield;
  const ours = (i: number): boolean => ceiling[i] === 0 && lake[i]! > BANK_STRIP_METRES;
  const { faces, breaks } = breakAtCliffs(raster, cliffs ?? [], heights, tolerance, ours, course, lake);
  if (cliffs) {
    yield;
    const at = cellOf(raster);
    const read = reader(raster);
    // Between two vertices far from every lake, not infinity less infinity.
    const lakeM = lake.map((d) => Math.min(d, 1e4));
    faces.push(...(yield* shoreRocks({
      shores: shoreLines(shore, lakes),
      waterAt: (x, z) => Math.min(shore.at(x, z).shoreM, read(lakeM, x, z)),
      slopeAt: (x, z) => {
        const { c, r } = at(x, z);
        const i = r * cols + c;
        return drawn[i] === 1 ? steepAt(i, originX + c * cell, originZ + r * cell)?.slope ?? null : null;
      },
    })));
  }
  const clearM = course.map((d, i) => Math.min(d - BANK_STRIP_METRES, lake[i]! - LAKE_SHORE_WIDTH_METRES));
  const overBankM = course.map((d, i) => (Number.isFinite(known[i]!) && d < BANK_STRIP_METRES + cell && lake[i]! > LAKE_SHORE_WIDTH_METRES ? Math.max(0, heights[i]! - bank[i]!) : 0));
  return { originX, originZ, cell, cols, rows, heights, inside, tolerance, ceiling, clearM, overBankM, waterM, reachM, treelineY, cliffs: faces, breaks };
}

export const buildTerrainField = (input: TerrainFieldInput): TerrainField | null => finish(terrainFieldSteps(input));
