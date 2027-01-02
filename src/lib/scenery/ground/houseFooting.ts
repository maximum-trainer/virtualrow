/**
 * `house-footing` — a home's foot as it reads from the water: a strip of
 * gravel or paving along every wall (a drip strip, a marciapiede), and at
 * the walls the river sees a clipped hedge, a few plants of different kinds
 * and sizes in a bed, or nothing; a clipped column at a corner of some.
 *
 * Before it, a 1.3 m ring lay under a row of the same shrub tile every 3 m
 * at every house: seen edge-on from the boat the ring was under a pixel and
 * behind the shrubs, and the rows read as one stamp repeated. Every plant
 * is a kit model (GLB-first); nothing is built at runtime. Pure, scene
 * metres (x, z).
 */
import { boxDistance, boxPatch, type Box, type GroundPatch, type Point } from '../groundPatches';
import type { SceneryRegion } from '../../scene/sceneryRegion';
import { STREET_STYLES, type LaidSurface, type StreetRegion } from '../streetStyles';
import { wallsOf, yawAlong } from './geometry';
import { ROLL } from './rolls';
import type { GroundHouse, GroundProp, Roll } from './types';

export interface HouseFooting {
  /** Loose gravel, or a paved strip (laid as a path, in `surface`). */
  readonly kind: 'gravel' | 'path';
  readonly surface?: LaidSurface | undefined;
  /** The share of homes with a clipped column at a corner the river sees. */
  readonly columns: number;
}

/** Where a home stands in gravel; everywhere else the strip is paved in the region's terrace stone. */
const GRAVEL_REGIONS: ReadonlySet<StreetRegion> = new Set(['britain', 'france', 'central-europe', 'nordic', 'pacific-northwest', 'other']);
/** Where cypress and juniper columns stand at the corners of most homes. */
const COLUMN_REGIONS: ReadonlySet<StreetRegion> = new Set(['mediterranean', 'arid', 'south-america']);

/**
 * The region a home's strip is laid by: its streets', but all of Italy lays
 * a paved marciapiede round a house, north of the olive line too (Turin's
 * streets are central Europe's).
 */
export const footingRegionFor = (streets: StreetRegion, region: SceneryRegion | null): StreetRegion => (region === 'it' ? 'mediterranean' : streets);

export const footingFor = (region: StreetRegion): HouseFooting => {
  const columns = COLUMN_REGIONS.has(region) ? 0.55 : 0.25;
  return GRAVEL_REGIONS.has(region) ? { kind: 'gravel', columns } : { kind: 'path', surface: STREET_STYLES[region].terrace, columns };
};

/** The strip at the wall is this wide, metres: no paved square (`lone-aprons`). */
export const FOOTING_MIN_M = 0.5;
export const FOOTING_MAX_M = 0.9;

/** How wide a home's strip is; narrower where the bank is nearer than that. */
export const footingWidth = (h: GroundHouse, room: number, roll: Roll): number =>
  Math.max(FOOTING_MIN_M, Math.min(FOOTING_MIN_M + (FOOTING_MAX_M - FOOTING_MIN_M) * roll(h.x, h.z, ROLL.footingWidth), room));

/**
 * The strip, one piece a wall, each running on past the corners. A piece of
 * its own a wall, so each is widened across when far off (the bank shader
 * widens gravel and paths), and every side keeps a line at its foot.
 */
export const footingStrips = (h: GroundHouse, footing: HouseFooting, room: number, roll: Roll): GroundPatch[] => {
  const w = footingWidth(h, room, roll);
  return wallsOf(h).map(({ n, off, half }) => {
    const patch = boxPatch(footing.kind, { x: h.x + n[0] * (off + w / 2), z: h.z + n[1] * (off + w / 2), yaw: Math.atan2(n[0], -n[1]), halfAlong: half + w, halfAcross: w / 2 });
    return footing.surface === undefined ? patch : { ...patch, surface: footing.surface };
  });
};

/** The kit models what grows at a home's walls is drawn from. */
export const PLANTING_MODELS = {
  hedge: 'f51-garden-hedge',
  mound: 'f25-bramble-scrub',
  clump: 'f26-fern-clump',
  shrubs: 's15-shrub-border',
  column: 'e10-italian-cypress',
} as const;
export const PLANTING_IDS: readonly string[] = Object.values(PLANTING_MODELS);

/** A run of wall to plant along: its middle at the plants' back, along `t`, out `n`, `half` long each way. */
export interface PlantRun {
  readonly x: number;
  readonly z: number;
  readonly t: Point;
  readonly n: Point;
  readonly half: number;
}

/** Whether a plant reaching `reach` metres may stand at (x, z). */
export type PlantFree = (x: number, z: number, reach: number) => boolean;

interface Planted {
  readonly props: GroundProp[];
  readonly beds: GroundPatch[];
}

const NOTHING: Planted = { props: [], beds: [] };

/** One plant of a mixed bed: its kind, scale, stretch and the metres it covers along and out. */
interface Plant {
  readonly what: 'mound' | 'clump' | 'shrubs';
  readonly size: number;
  readonly stretch?: readonly [number, number];
  readonly wide: number;
  readonly deep: number;
}

const plantAt = (pick: number, grow: number): Plant => {
  // A shrub mound 0.6 to 1.1 m across, a perennial clump 0.8 to 1.3 m, or a short piece of low border.
  if (pick < 0.5) {
    const size = 0.3 + 0.25 * grow;
    return { what: 'mound', size, wide: 2 * size, deep: 2 * size };
  }
  if (pick < 0.85) {
    const size = 0.9 + 0.55 * grow;
    return { what: 'clump', size, wide: 0.9 * size, deep: 0.9 * size };
  }
  const size = 0.75 + 0.25 * grow;
  const long = 0.45 + 0.25 * grow;
  return { what: 'shrubs', size, stretch: [long, 1], wide: 3 * size * long, deep: 0.9 * size };
};

/** A clipped hedge a share of the run long, somewhere along it. */
const hedgeOf = (run: PlantRun, free: PlantFree, roll: Roll, lift: number): Planted => {
  const size = 0.55 + 0.2 * roll(run.x, run.z, ROLL.plantSize);
  const deep = 0.8 * size;
  const long = Math.min(2 * run.half - 0.4, 2 * run.half * (0.4 + 0.45 * roll(run.x, run.z, ROLL.plantLength)));
  if (long < 1.8) return NOTHING;
  const slide = (run.half - long / 2 - 0.2) * (2 * roll(run.x, run.z, ROLL.plantSlide) - 1);
  const at = (along: number): Point => [run.x + run.t[0] * along + run.n[0] * (0.1 + deep / 2), run.z + run.t[1] * along + run.n[1] * (0.1 + deep / 2)];
  const [x, z] = at(slide);
  if (![slide - long / 2 + deep / 2, slide, slide + long / 2 - deep / 2].every((u) => free(...at(u), deep / 2))) return NOTHING;
  return { props: [{ what: 'hedge', x, z, yaw: yawAlong(run.t[0], run.t[1]), pick: 0, size, stretch: [long / (6 * size), 1], ...(lift > 0 ? { lift } : {}) }], beds: [] };
};

/** One to four plants of different kinds and sizes, at uneven gaps, in a bed of their own. */
const bedOf = (run: PlantRun, free: PlantFree, roll: Roll, lift: number): Planted => {
  const count = 1 + Math.floor(roll(run.x, run.z, ROLL.plantCount) * 3.999);
  const plants: Plant[] = [];
  const gaps: number[] = [];
  for (let k = 0; k < count; k += 1) {
    const [kx, kz] = [run.x + run.t[0] * k * 1.7, run.z + run.t[1] * k * 1.7];
    plants.push(plantAt(roll(kx, kz, ROLL.plantKind), roll(kx, kz, ROLL.plantSize)));
    gaps.push(k === 0 ? 0 : 0.15 + 0.9 * roll(kx, kz, ROLL.plantGap));
  }
  // As many as fit the run.
  const span = (n: number): number => plants.slice(0, n).reduce((m, p, k) => m + p.wide + (gaps[k] ?? 0), 0);
  let fit = count;
  while (fit > 0 && span(fit) > 2 * run.half - 0.4) fit -= 1;
  if (fit === 0) return NOTHING;
  const from = -span(fit) / 2 + (run.half - 0.2 - span(fit) / 2) * (2 * roll(run.x, run.z, ROLL.plantSlide) - 1);
  const props: GroundProp[] = [];
  let cursor = from;
  let deepest = 0;
  let [first, last] = [Infinity, -Infinity];
  plants.slice(0, fit).forEach((p, k) => {
    cursor += gaps[k] ?? 0;
    const along = cursor + p.wide / 2;
    cursor += p.wide;
    const out = 0.1 + p.deep / 2;
    const x = run.x + run.t[0] * along + run.n[0] * out;
    const z = run.z + run.t[1] * along + run.n[1] * out;
    if (!free(x, z, Math.max(p.wide, p.deep) / 2)) return;
    const turn = roll(x, z, ROLL.plantTurned);
    props.push({ what: p.what, x, z, yaw: yawAlong(run.t[0], run.t[1]) + (p.what === 'shrubs' ? (turn < 0.5 ? Math.PI : 0) : turn * 2 * Math.PI), pick: turn, size: p.size, ...(p.stretch ? { stretch: p.stretch } : {}), ...(lift > 0 ? { lift } : {}) });
    deepest = Math.max(deepest, p.deep);
    first = Math.min(first, along - p.wide / 2);
    last = Math.max(last, along + p.wide / 2);
  });
  if (props.length === 0) return NOTHING;
  const reach = deepest + 0.45;
  const bed: Box = {
    x: run.x + run.t[0] * ((first + last) / 2) + run.n[0] * (reach / 2),
    z: run.z + run.t[1] * ((first + last) / 2) + run.n[1] * (reach / 2),
    yaw: Math.atan2(run.t[1], run.t[0]),
    halfAlong: (last - first) / 2 + 0.3,
    halfAcross: reach / 2,
  };
  return { props, beds: lift > 0 ? [] : [boxPatch('bed', bed)] };
};

/** Shares of the runs left bare and hedged; the rest is a bed of a few plants. */
export interface RunShares {
  readonly bare: number;
  readonly hedge: number;
}

/** What grows along one run: nothing, a clipped hedge, or a bed of a few plants. */
export const plantRun = (run: PlantRun, free: PlantFree, roll: Roll, shares: RunShares, lift = 0): Planted => {
  const style = roll(run.x, run.z, ROLL.plantStyle);
  if (style < shares.bare) return NOTHING;
  return style < shares.bare + shares.hedge ? hedgeOf(run, free, roll, lift) : bedOf(run, free, roll, lift);
};

const HOME_SHARES: RunShares = { bare: 0.25, hedge: 0.22 };
const BLOCK_SHARES: RunShares = { bare: 0.5, hedge: 0.2 };
/** Plants need this much room past the strip before the bank, metres. */
const PLANT_ROOM_M = 1.2;

/**
 * What grows at the walls of `h` the river sees, beyond its strip, clear of
 * the terrace and of `doors`; and the beds the plants stand in.
 */
export const planting = (h: GroundHouse, inland: Point, room: number, doors: readonly Point[], roll: Roll, footing: HouseFooting, terrace: Box | null): Planted => {
  if (h.use === 'works') return NOTHING;
  const w = h.use === 'home' ? footingWidth(h, room, roll) : 0.3;
  if (room < w + PLANT_ROOM_M) return NOTHING;
  const free: PlantFree = (x, z, reach) =>
    (terrace === null || boxDistance(terrace, x, z) > reach + 0.6) && doors.every((d) => Math.hypot(d[0] - x, d[1] - z) > reach + 1.9);
  const shares = h.use === 'home' ? HOME_SHARES : BLOCK_SHARES;
  const walls = wallsOf(h).filter(({ n }) => n[0] * inland[0] + n[1] * inland[1] <= 0.35);
  const runs = walls.map(({ n, off, half }) => plantRun({ x: h.x + n[0] * (off + w), z: h.z + n[1] * (off + w), t: [-n[1], n[0]], n, half }, free, roll, shares));
  const column = h.use === 'home' ? columnOf(h, inland, w, free, roll, footing) : [];
  return { props: [...runs.flatMap((r) => r.props), ...column], beds: runs.flatMap((r) => r.beds) };
};

/** A clipped column at one of the corners the river sees, at a share of the homes. */
const columnOf = (h: GroundHouse, inland: Point, w: number, free: PlantFree, roll: Roll, footing: HouseFooting): GroundProp[] => {
  if (roll(h.x, h.z, ROLL.column) >= footing.columns) return [];
  const [c, s] = [Math.cos(h.yaw), Math.sin(h.yaw)];
  const corners = [[1, 1], [1, -1], [-1, 1], [-1, -1]].flatMap(([i = 1, j = 1]) => {
    const d: Point = [(i * c - j * s) / Math.SQRT2, (i * s + j * c) / Math.SQRT2];
    if (d[0] * inland[0] + d[1] * inland[1] >= 0) return [];
    const reach = w * Math.SQRT2 + 0.55;
    const x = h.x + c * i * h.halfAlong - s * j * h.halfAcross + d[0] * reach;
    const z = h.z + s * i * h.halfAlong + c * j * h.halfAcross + d[1] * reach;
    return free(x, z, 0.35) ? [[x, z] as const] : [];
  });
  const at = corners[Math.min(corners.length - 1, Math.floor(roll(h.x, h.z, ROLL.columnCorner) * corners.length))];
  if (!at) return [];
  const [x, z] = at;
  return [{ what: 'column', x, z, yaw: roll(x, z, ROLL.plantTurned) * 2 * Math.PI, pick: 0, size: 0.15 + 0.08 * roll(h.x, h.z, ROLL.columnSize) }];
};
