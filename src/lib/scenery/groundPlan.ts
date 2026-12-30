/**
 * `house-grounds`, `mapped-ways`, `field-trails` — how the ground between the
 * river and the houses is used.
 *
 * Houses stood in open grass, which they never do: there is a terrace at the
 * wall, a way to the door, a drive with a car on it, a lane the drives come
 * off, a car park beside a block. And people wear the grass: a trodden line
 * along a park's bank, a spur down to an angler's spot. The rules, in order:
 *
 * - **Every building stands on something.** A home gets a planted bed and a
 *   terrace round it, deeper to the water; a block or a shop gets paving; a
 *   works gets asphalt.
 * - **Every building can be reached.** A drive runs to the nearest mapped
 *   street or path that no other house stands in the way of. Homes the map
 *   gives no street share a lane laid behind them, on the side away from the
 *   water; a home by itself has a gravel drive leading inland.
 * - **Big buildings have somewhere to park**, more often than not: rows of
 *   bays on a free side, off the bank.
 * - **Mapped ways lie where the map has them**, moved off the drawn water.
 * - **A trail is worn only where people walk and no path was built**: parks,
 *   verges, meadows and woods with a natural bank, not past a garden, not in
 *   a reed bed, not where a mapped path already runs along.
 *
 * Pure, in scene metres (x, z), the same for a course every time.
 */
import type { ScenePoint } from '../adapters/landscapeService';
import type { WaterfrontKind, WaterfrontLand } from '../utils/waterfronts';
import { thinLine, wayPoints, type GroundWay } from '../utils/groundWays';
import { fitFootprint } from './footprintFit';
import { boxDistance, boxIndex, boxPatch, linePatches, patchBox, surfaced, WALK_M, type Box, type GroundPatch, type PatchKind, type Point } from './groundPatches';
import { nearestAlongCourse } from './horizonRelief';
import { cellHash } from './seededRandom';
import type { StreetStyle } from './streetStyles';

/** What a building is used for, as far as its ground cares. */
export type HouseUse = 'home' | 'block' | 'works' | 'other';

export interface GroundHouse extends Box {
  readonly use: HouseUse;
}

/** Something standing on the plan: a model, where, and which way it faces. */
export interface GroundProp {
  readonly what: 'car' | 'bench' | 'lamp' | 'bin' | 'fingerpost' | 'sign-limit' | 'sign-parking' | 'pole' | 'terrace' | 'parasol' | 'shrubs';
  readonly x: number;
  readonly z: number;
  /** About +Y; the model's +X maps to (cos yaw, 0, -sin yaw). */
  readonly yaw: number;
  /** A lamp beside a street, not along a path. */
  readonly street?: true;
  /** 0..1, to pick a variant or a colour. */
  readonly pick: number;
  /** Stretch along the model's own X and Z; 1 when omitted. */
  readonly stretch?: readonly [number, number];
  /** Metres it stands over the ground; 0 when omitted. */
  readonly lift?: number;
}

export interface GroundPlan {
  readonly patches: readonly GroundPatch[];
  readonly props: readonly GroundProp[];
}

export type Side = 'left' | 'right';

export interface GroundPlanInput {
  readonly course: readonly ScenePoint[];
  readonly lengthM: number;
  /** The water's half-width at `along` metres on `side`. */
  readonly halfWidthAt: (along: number, side: Side) => number;
  /** The one bank with land on it, on a coastal course. */
  readonly landSide?: Side | undefined;
  readonly houses: readonly GroundHouse[];
  readonly ways: readonly GroundWay[];
  /** Where bridges cross, metres along: their ramps carry the road over the bank. */
  readonly crossings?: readonly number[] | undefined;
  readonly bankAt: (along: number, side: Side) => { readonly kind: WaterfrontKind; readonly land: WaterfrontLand };
  /** `regional-streets` — what the region lays and paints; every way its kind's own look without it. */
  readonly streets?: StreetStyle | undefined;
  readonly options: { readonly grounds: boolean; readonly ways: boolean; readonly trails: boolean; readonly furniture?: boolean };
}

/** Ground this near the water is bank, not garden: nothing is laid on it but a path to the water, metres. */
export const BANK_CLEAR_M = 2.4;
/** Buildings further than this from the shore are out of the rower's sight of their ground, metres. */
export const GROUNDS_REACH_M = 130;
/** A drive is no longer than this; past it the home is given a lane instead, metres. */
export const DRIVE_MAX_M = 60;
/** A drive that leaves a house at a slant is no longer than this, metres. */
export const SLANT_MAX_M = 22;
/** Homes this far apart along the bank share a lane, metres. */
export const LANE_GAP_M = 90;
/** A building with this much ground under it may have a car park, m². */
export const LOT_MIN_AREA_M2 = 260;
export const LOT_CHANCE = 0.65;
/** A bridge's ramp runs this far inland, and its road lies within this of where it crosses, metres. */
export const RAMP_M = 75;
export const RAMP_REACH_M = 22;
export const BAY_M = 2.5;
export const BAY_DEPTH_M = 5;
export const AISLE_M = 6;
/** A street has a pavement where a building stands this near its edge, metres. */
export const WALK_HOUSE_M = 22;

const WAY_LOOK: Readonly<Record<Exclude<GroundWay['kind'], 'parking'>, { readonly half: number; readonly hard: PatchKind; readonly soft: PatchKind }>> = {
  foot: { half: 1, hard: 'path', soft: 'gravel' },
  cycle: { half: 1.4, hard: 'path', soft: 'gravel' },
  track: { half: 1.5, hard: 'gravel', soft: 'gravel' },
  lane: { half: 2.6, hard: 'asphalt', soft: 'gravel' },
  road: { half: 3.7, hard: 'road', soft: 'asphalt' },
};

/** The share of a bank's stretches with a trail worn along them, by its land; land not named has none. */
export const TRAIL_SHARE: Readonly<Partial<Record<WaterfrontLand, number>>> = {
  park: 0.85, verge: 0.6, meadow: 0.5, wood: 0.4, unknown: 0.35, bare: 0.2,
};
/** A trail's stretches, metres of bank, and how many metres from the water it wanders between. */
export const TRAIL_RUN_M = 240;
export const TRAIL_INSET_M: readonly [number, number] = [3.4, 7.5];
const TRAIL_STEP_M = 8;
const TRAIL_HALF_M = 0.6;
/** A mapped path this near the water does the trail's job, metres. */
const TRAIL_PATH_CLEAR_M = 26;
/** No trail within this of a home's wall: that is its garden, metres. */
const TRAIL_HOUSE_CLEAR_M = 14;

/** Where along the course a point stands, and how to stand something beside the course. */
const courseFrame = (course: readonly ScenePoint[]) => {
  const starts: number[] = [];
  let total = 0;
  course.forEach(([x, z], i) => {
    const before = course[i - 1];
    if (before) total += Math.hypot(x - before[0], z - before[1]);
    starts.push(total);
  });
  /** (x, z) `out` metres off the course on `side`, `along` metres down it, with the way inland and downstream. */
  const beside = (along: number, side: Side, out: number) => {
    let lo = 0;
    let hi = Math.max(0, course.length - 2);
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] ?? 0) <= along) lo = mid;
      else hi = mid - 1;
    }
    const a = course[lo] ?? [0, 0];
    const b = course[lo + 1] ?? a;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const dx = (b[0] - a[0]) / len;
    const dz = (b[1] - a[1]) / len;
    const t = along - (starts[lo] ?? 0);
    const sign = side === 'left' ? -1 : 1;
    const inland: Point = [-dz * sign, dx * sign];
    const down: Point = [dx, dz];
    return { x: a[0] + dx * t + inland[0] * out, z: a[1] + dz * t + inland[1] * out, inland, down };
  };
  return { beside };
};

/** Half the box's extent along unit (nx, nz). */
const extentAlong = (box: Box, nx: number, nz: number): number => {
  const c = Math.cos(box.yaw);
  const s = Math.sin(box.yaw);
  return Math.abs(nx * c + nz * s) * box.halfAlong + Math.abs(-nx * s + nz * c) * box.halfAcross;
};

/** The yaw that turns a model's +X along (dx, dz). */
const yawAlong = (dx: number, dz: number): number => Math.atan2(-dz, dx);

/** Metres from `from` along unit `n` to the segment a-b, or null when it misses. */
const rayHit = (from: Point, n: Point, a: Point, b: Point): number | null => {
  const ex = b[0] - a[0];
  const ez = b[1] - a[1];
  const cross = n[0] * ez - n[1] * ex;
  if (Math.abs(cross) < 1e-6) return null;
  const px = a[0] - from[0];
  const pz = a[1] - from[1];
  const d = (px * ez - pz * ex) / cross;
  const t = (px * n[1] - pz * n[0]) / cross;
  return d > 0 && t >= 0 && t <= 1 ? d : null;
};

const closest = (x: number, z: number, [ax, az]: Point, [bx, bz]: Point): { x: number; z: number; d: number } => {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2)) : 0;
  const px = ax + dx * t;
  const pz = az + dz * t;
  return { x: px, z: pz, d: Math.hypot(x - px, z - pz) };
};

/** A stretch of way to furnish. */
interface Walk {
  readonly points: readonly Point[];
  readonly half: number;
  readonly car: boolean;
  readonly path: boolean;
  readonly hard: boolean;
}

/** Furniture further than this from the shore is not in the rower's sight, metres. */
export const FURNITURE_REACH_M = 60;
/** A bench this near the shore looks at the river, metres. */
export const BENCH_REACH_M = 22;
export const BENCH_APART_M = 45;
export const LAMP_APART_M = 30;
const POLE_APART_M = 40;
const SIGN_APART_M = 110;
const FINGERPOST_APART_M = 40;
/** And this far from anything else that stands there. */
const PROP_CLEAR_M = 1.2;

/** The yaw that turns a kit model's front (its -Z) along (dx, dz). */
export const yawFacing = (dx: number, dz: number): number => Math.atan2(-dx, -dz);

interface WaySegment {
  readonly a: Point;
  readonly b: Point;
  /** Cars use it. */
  readonly drivable: boolean;
}

export const planGround = (input: GroundPlanInput): GroundPlan => {
  const { course, lengthM, halfWidthAt, landSide, options } = input;
  if (course.length < 2 || !(lengthM > 0)) return { patches: [], props: [] };
  const patches: GroundPatch[] = [];
  const props: GroundProp[] = [];
  const { beside } = courseFrame(course);
  /** Metres from the drawn shore, negative on the water; and where along the course. */
  const shoreOf = (x: number, z: number) => {
    const near = nearestAlongCourse(course, x, z);
    return { ...near, fromWater: near.distance - halfWidthAt(near.along, near.side) };
  };
  const onLand = (side: Side): boolean => landSide === undefined || side === landSide;
  const roll = (x: number, z: number, salt: number): number => cellHash(Math.round(x * 2), Math.round(z * 2), salt);

  const houses = input.houses.filter((h) => {
    const s = shoreOf(h.x, h.z);
    return s.fromWater > 0 && s.fromWater < GROUNDS_REACH_M && onLand(s.side);
  });
  const houseIndex = boxIndex<GroundHouse>();
  for (const h of input.houses) houseIndex.add(h, h);
  /** Whether a straight way `half` wide from a to b is clear of every house but `own`, and of the water. */
  const clear = (a: Point, b: Point, half: number, own?: GroundHouse): boolean => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(len / 2));
    for (let k = 0; k <= steps; k += 1) {
      const x = a[0] + ((b[0] - a[0]) * k) / steps;
      const z = a[1] + ((b[1] - a[1]) * k) / steps;
      if (houseIndex.hit(x, z, half + 0.3, own) || shoreOf(x, z).fromWater < BANK_CLEAR_M) return false;
    }
    return true;
  };

  // Mapped ways.
  const segments = boxIndex<WaySegment>();
  const waysNear: WaySegment[] = [];
  const walks: Walk[] = [];
  const addSegment = (a: Point, b: Point, drivable: boolean): void => {
    const segment = { a, b, drivable };
    waysNear.push(segment);
    segments.add({ x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, yaw: Math.atan2(b[1] - a[1], b[0] - a[0]), halfAlong: Math.hypot(b[0] - a[0], b[1] - a[1]) / 2, halfAcross: 0 }, segment);
  };
  const lots: Box[] = [];
  const lotIndex = boxIndex<Box>();
  const footways = boxIndex<GroundPatch>();
  const streets: { points: Point[]; half: number }[] = [];
  const addLot = (lot: Box): void => {
    lots.push(lot);
    lotIndex.add(lot, lot);
  };
  if (options.ways) {
    for (const way of input.ways) {
      const points = wayPoints(way);
      if (way.kind === 'parking') {
        const box = fitFootprint(points);
        const lot: Box = { x: box.x, z: box.z, yaw: box.yaw, halfAlong: box.halfWidth, halfAcross: box.halfDepth };
        const s = shoreOf(lot.x, lot.z);
        if (Math.min(lot.halfAlong, lot.halfAcross) < 2.5 || s.fromWater - extentAlong(lot, ...beside(s.along, s.side, 0).inland) < BANK_CLEAR_M || !onLand(s.side)) continue;
        addLot(lot);
        continue;
      }
      const look = WAY_LOOK[way.kind];
      const half = Math.max(0.5, Math.min(7, way.widthM !== undefined ? way.widthM / 2 : look.half));
      let run: Point[] = [];
      const flush = (): void => {
        const drawn = linePatches(way.hard ? look.hard : look.soft, run, half);
        const own = way.surface ?? (way.kind === 'lane' && way.hard ? input.streets?.lane : undefined);
        patches.push(...surfaced(drawn, input.streets ? own : undefined));
        if (way.kind === 'foot') for (const p of drawn) footways.add(patchBox(p), p);
        if ((way.kind === 'lane' || way.kind === 'road') && way.hard && way.service !== true) streets.push({ points: run, half });
        if (run.length > 1) walks.push({ points: run, half, car: way.kind === 'lane' || way.kind === 'road', path: way.kind === 'foot' || way.kind === 'cycle', hard: way.hard });
        run.forEach((b, i) => {
          const a = run[i - 1];
          if (a) addSegment(a, b, way.kind === 'lane' || way.kind === 'road' || way.kind === 'track');
        });
        run = [];
      };
      const fine = bendable(points, 12);
      for (const [i, [x, z]] of fine.entries()) {
        const s = shoreOf(x, z);
        // The approach to a bridge lies on the bridge's ramp, not on the lawn beside it.
        if (way.kind === 'road' || way.kind === 'lane') {
          const next = fine[i + 1] ?? fine[i - 1];
          const { down } = beside(s.along, s.side, 0);
          const len = next ? Math.hypot(next[0] - x, next[1] - z) || 1 : 1;
          const across = next ? Math.abs((next[0] - x) * -down[1] + (next[1] - z) * down[0]) / len : 0;
          if (across > 0.6 && s.fromWater < RAMP_M && input.crossings?.some((c) => Math.abs(c - s.along) < RAMP_REACH_M)) {
            flush();
            continue;
          }
        }
        // A way the drawn shore covers a little is moved back onto the bank;
        // one further out crosses the water, and ends at it.
        const back = BANK_CLEAR_M + half - s.fromWater;
        if (!onLand(s.side) || s.fromWater < -10) {
          flush();
          continue;
        }
        if (back <= 0) {
          run.push([x, z]);
          continue;
        }
        const at = beside(s.along, s.side, halfWidthAt(s.along, s.side) + BANK_CLEAR_M + half);
        run.push([at.x, at.z]);
      }
      flush();
    }
  }

  const { streets: style } = input;
  if (style) {
    // A pavement each side of a street with buildings on it, under the street's
    // own box; none where the map has the footway itself.
    for (const { points, half } of streets) {
      let run: Point[] = [];
      const flush = (): void => {
        patches.push(...surfaced(linePatches('walk', thinLine(run, 0.3), half + WALK_M), style.pavement));
        run = [];
      };
      points.forEach((b, i) => {
        const a = points[i - 1];
        if (!a) return;
        const x = (a[0] + b[0]) / 2;
        const z = (a[1] + b[1]) / 2;
        const built = houseIndex.hit(x, z, half + WALK_HOUSE_M) !== null;
        const mapped = footways.hit(x, z, half + WALK_M + 1.5) !== null;
        const room = [a, b].every(([px, pz]) => shoreOf(px, pz).fromWater - half - WALK_M > BANK_CLEAR_M);
        if (!built || mapped || !room) flush();
        else run = run.length > 0 ? [...run, b] : [a, b];
      });
      flush();
    }
  }

  /**
   * The way `h` is reached from: straight out from one of its walls, as
   * drives are laid, else by the shortest line to a way close by.
   */
  const reachWay = (h: GroundHouse): { from: Point; to: Point; drivable: boolean } | null => {
    const reach = DRIVE_MAX_M + Math.max(h.halfAlong, h.halfAcross);
    const near = waysNear.filter(({ a, b }) =>
      Math.min(a[0], b[0]) < h.x + reach && Math.max(a[0], b[0]) > h.x - reach && Math.min(a[1], b[1]) < h.z + reach && Math.max(a[1], b[1]) > h.z - reach);
    const c = Math.cos(h.yaw);
    const s = Math.sin(h.yaw);
    const slide = roll(h.x, h.z, 42) - 0.5;
    const walls = [
      { n: [c, s] as const, off: h.halfAlong, wide: h.halfAcross },
      { n: [-c, -s] as const, off: h.halfAlong, wide: h.halfAcross },
      { n: [-s, c] as const, off: h.halfAcross, wide: h.halfAlong },
      { n: [s, -c] as const, off: h.halfAcross, wide: h.halfAlong },
    ];
    const straight = walls.flatMap(({ n, off, wide }) => {
      // Towards one end of the wall, not at the middle of every house alike.
      const at = slide * Math.max(0, wide - 1.6) * 1.4;
      const from: Point = [h.x + n[0] * off - n[1] * at, h.z + n[1] * off + n[0] * at];
      return near.flatMap((way) => {
        const d = rayHit(from, n, way.a, way.b);
        // A street is worth a longer drive than a footpath.
        return d === null || d > DRIVE_MAX_M ? [] : [{ from, to: [from[0] + n[0] * d, from[1] + n[1] * d] as const, drivable: way.drivable, cost: way.drivable ? d : d * 1.8 }];
      });
    });
    const slanting = near.flatMap((way) => {
      const c2 = closest(h.x, h.z, way.a, way.b);
      const from = wallPoint(h, [(c2.x - h.x) / (c2.d || 1), (c2.z - h.z) / (c2.d || 1)]);
      const d = Math.hypot(c2.x - from[0], c2.z - from[1]);
      return d > SLANT_MAX_M ? [] : [{ from, to: [c2.x, c2.z] as const, drivable: way.drivable, cost: 12 + (way.drivable ? d : d * 1.8) }];
    });
    return [...straight, ...slanting].sort((p, q) => p.cost - q.cost).slice(0, 8).find((o) => clear(o.from, o.to, 1.2, h)) ?? null;
  };

  /** A drive from `from` to `to`, with a car on it more often than not. */
  const doors = new Map<GroundHouse, Point[]>();
  const drive = (h: GroundHouse, from: Point, to: Point, kind: PatchKind, half: number): void => {
    doors.set(h, [...(doors.get(h) ?? []), from]);
    patches.push(...surfaced(linePatches(kind, [from, to], half), kind === 'asphalt' && h.use === 'home' ? input.streets?.drive : undefined));
    const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
    if (h.use !== 'home' || half < 1.2 || len < 6.5 || roll(h.x, h.z, 31) > 0.62) return;
    const n: Point = [(to[0] - from[0]) / len, (to[1] - from[1]) / len];
    const nose = 3.1;
    props.push({ what: 'car', x: from[0] + n[0] * nose, z: from[1] + n[1] * nose, yaw: yawAlong(n[0], n[1]) + (roll(h.x, h.z, 32) < 0.3 ? Math.PI : 0), pick: roll(h.x, h.z, 33) });
  };

  if (options.grounds) {
    const stranded: { h: GroundHouse; along: number; side: Side; out: number }[] = [];
    for (const h of houses) {
      const s = shoreOf(h.x, h.z);
      const { inland } = beside(s.along, s.side, 0);
      const room = s.fromWater - extentAlong(h, ...inland) - BANK_CLEAR_M;
      patches.push(...standingGround(h, inland, room, roll).map((p) => (p.kind === 'paving' && input.streets ? { ...p, surface: input.streets.terrace } : p)));
      props.push(...terraceOf(h, inland, room, roll));
      const lot = h.use !== 'home' && 4 * h.halfAlong * h.halfAcross >= LOT_MIN_AREA_M2 && roll(h.x, h.z, 51) < LOT_CHANCE
        ? lotBeside(h, inland, (x, z) => !houseIndex.hit(x, z, 1) && shoreOf(x, z).fromWater > 9 && !segments.hit(x, z, 2.5) && !lotIndex.hit(x, z, 1))
        : null;
      if (lot) addLot(lot);
      const way = reachWay(h);
      if (!way) {
        stranded.push({ h, along: s.along, side: s.side, out: s.distance });
        continue;
      }
      // Its car park has a way of its own.
      if (lot && way.drivable) continue;
      const wide = h.use === 'works' ? 3 : h.use === 'block' ? 2.4 : 1.45;
      const kind: PatchKind = !way.drivable ? 'path' : h.use === 'home' && roll(h.x, h.z, 41) < 0.5 ? 'gravel' : 'asphalt';
      drive(h, way.from, way.to, kind, way.drivable ? wide : 0.7);
    }
    for (const side of ['left', 'right'] as const) {
      const row = stranded.filter((s) => s.side === side).sort((p, q) => p.along - q.along);
      const groups: (typeof row)[] = [];
      for (const s of row) {
        const last = groups[groups.length - 1];
        const before = last?.[last.length - 1];
        if (last && before && s.along - before.along < LANE_GAP_M) last.push(s);
        else groups.push([s]);
      }
      for (const group of groups) layLane(group, side);
    }
  }

  /** The lane behind a row of homes no mapped street reaches, and each one's drive to it. */
  function layLane(group: readonly { h: GroundHouse; along: number; side: Side; out: number }[], side: Side): void {
    const first = group[0];
    const last = group[group.length - 1];
    if (!first || !last) return;
    if (group.length === 1) {
      const { inland } = beside(first.along, side, 0);
      const from = wallPoint(first.h, inland);
      const to: Point = [from[0] + inland[0] * 48, from[1] + inland[1] * 48];
      const short: Point = [from[0] + inland[0] * 14, from[1] + inland[1] * 14];
      const end = [to, short].find((p) => clear(from, p, 1.3, first.h));
      if (end) drive(first.h, from, end, 'gravel', 1.45);
      return;
    }
    // Behind the hindmost home near each step, so the lane passes them all.
    const behind = (along: number): number => {
      let out = 0;
      for (const s of group) {
        if (Math.abs(s.along - along) > 45) continue;
        out = Math.max(out, s.out + extentAlong(s.h, ...beside(s.along, side, 0).inland) + 8);
      }
      return out;
    };
    const from = first.along - 26;
    const steps = Math.max(2, Math.ceil((last.along + 26 - from) / 14));
    const outs = Array.from({ length: steps + 1 }, (_, k) => behind(from + ((last.along + 26 - from) * k) / steps));
    const eased = outs.map((_, k) => {
      const near = outs.slice(Math.max(0, k - 2), k + 3).filter((o) => o > 0);
      return Math.max(outs[k] ?? 0, near.reduce((a, b) => a + b, 0) / Math.max(1, near.length));
    });
    const half = group.length >= 4 ? 2.4 : 1.8;
    const line = eased.map((out, k): Point => {
      const along = Math.max(0, Math.min(lengthM, from + ((last.along + 26 - from) * k) / steps));
      // Further back where another house, or a car park, is in the way.
      for (let more = 0; more <= 36; more += 3) {
        const at = beside(along, side, out + more);
        if (!houseIndex.hit(at.x, at.z, half + 4) && !lotIndex.hit(at.x, at.z, half + 1)) return [at.x, at.z];
      }
      const at = beside(along, side, out);
      return [at.x, at.z];
    });
    // It comes from inland, at the end furthest from the water.
    const end = line[line.length - 1];
    if (end) {
      const { inland, down } = beside(Math.min(lengthM, last.along + 26), side, 0);
      line.push([end[0] + inland[0] * 18 + down[0] * 14, end[1] + inland[1] * 18 + down[1] * 14], [end[0] + inland[0] * 90 + down[0] * 22, end[1] + inland[1] * 90 + down[1] * 22]);
    }
    const kind: PatchKind = group.length >= 4 ? 'asphalt' : 'gravel';
    rounded(line).forEach((b, i, all) => {
      const a = all[i - 1];
      if (!a || !clear(a, b, half)) return;
      patches.push(...linePatches(kind, [a, b], half));
      addSegment(a, b, true);
      walks.push({ points: [a, b], half, car: true, path: false, hard: kind === 'asphalt' });
    });
    for (const s of group) {
      const way = reachWay(s.h);
      if (way) drive(s.h, way.from, way.to, roll(s.h.x, s.h.z, 41) < 0.6 ? 'gravel' : 'asphalt', 1.45);
    }
  }

  if (options.grounds) {
    // Last, when every drive is laid.
    for (const h of houses) {
      const s = shoreOf(h.x, h.z);
      const { inland } = beside(s.along, s.side, 0);
      const room = s.fromWater - extentAlong(h, ...inland) - BANK_CLEAR_M;
      if (room > SHRUB_REACH_M) continue;
      props.push(...shrubsOf(h, inland, room, doors.get(h) ?? [], roll).filter((p) => !houseIndex.hit(p.x, p.z, 0.3, h) && !segments.hit(p.x, p.z, 1.6) && !lotIndex.hit(p.x, p.z, 0.8)));
    }
  }
  for (const lot of lots) {
    patches.push(boxPatch('lot', lot));
    props.push(...parkedCars(lot, roll));
    const way = waysNear.filter((s) => s.drivable).map((s) => closest(lot.x, lot.z, s.a, s.b)).sort((p, q) => p.d - q.d)[0];
    if (way && way.d < DRIVE_MAX_M + lot.halfAlong) {
      const n: Point = [(way.x - lot.x) / (way.d || 1), (way.z - lot.z) / (way.d || 1)];
      const from = wallPoint(lot, n);
      if (clear(from, [way.x, way.z], 2.4)) patches.push(...linePatches('asphalt', [from, [way.x, way.z]], 2.6));
    }
  }

  if (options.trails) {
    for (const side of ['left', 'right'] as const) {
      if (!onLand(side)) continue;
      for (let run = 0; run * TRAIL_RUN_M < lengthM; run += 1) {
        const salt = side === 'left' ? 61 : 67;
        const wanders = (along: number): number => {
          const slow = Math.sin(along / 37 + cellHash(run, 3, salt) * 6) * 0.5 + 0.5;
          const quick = Math.sin(along / 11 + cellHash(run, 4, salt) * 6) * 0.25;
          return TRAIL_INSET_M[0] + (TRAIL_INSET_M[1] - TRAIL_INSET_M[0]) * Math.max(0, Math.min(1, slow + quick));
        };
        const share = cellHash(run, 1, salt);
        let line: Point[] = [];
        const flush = (): void => {
          if (line.length >= 5) {
            patches.push(...linePatches('trail', line, TRAIL_HALF_M));
            trailSpurs(line, side, run, salt);
          }
          line = [];
        };
        const from = run * TRAIL_RUN_M;
        for (let along = from; along <= Math.min(lengthM, from + TRAIL_RUN_M) + 1e-6; along += TRAIL_STEP_M) {
          const bank = input.bankAt(along, side);
          const edge = halfWidthAt(along, side);
          const at = beside(along, side, edge + wanders(along));
          const worn = bank.kind === 'soft' && share < (TRAIL_SHARE[bank.land] ?? 0)
            && !segments.hit(at.x, at.z, TRAIL_PATH_CLEAR_M > 24 ? 23.9 : TRAIL_PATH_CLEAR_M)
            && !houseIndex.hit(at.x, at.z, TRAIL_HOUSE_CLEAR_M)
            && !lotIndex.hit(at.x, at.z, 5)
            // Not on another leg's water.
            && shoreOf(at.x, at.z).fromWater > 1.2;
          if (worn) line.push([at.x, at.z]);
          else flush();
        }
        flush();
      }
    }
  }

  if (options.furniture === true) furnish();

  /**
   * What stands along the ways, where the rower can see it: benches to sit
   * and watch the river from, a bin by some of them, lamps where the town
   * is, a fingerpost where a path meets another way, signs by the streets
   * and at the car parks, and a line of poles along a country lane.
   */
  function furnish(): void {
    const taken = boxIndex<GroundProp>();
    const ofKind = new Map<GroundProp['what'], ReturnType<typeof boxIndex<GroundProp>>>();
    const stand = (what: GroundProp['what'], x: number, z: number, yaw: number, apartM: number, street = false): boolean => {
      const s = shoreOf(x, z);
      if (s.fromWater < BANK_CLEAR_M - 1 || s.fromWater > FURNITURE_REACH_M || taken.hit(x, z, PROP_CLEAR_M) || ofKind.get(what)?.hit(x, z, apartM) || houseIndex.hit(x, z, 1.2)) return false;
      const prop: GroundProp = { what, x, z, yaw, pick: roll(x, z, 81), ...(street ? { street: true as const } : {}) };
      props.push(prop);
      const own = ofKind.get(what) ?? boxIndex<GroundProp>();
      ofKind.set(what, own);
      for (const index of [taken, own]) index.add({ x, z, yaw: 0, halfAlong: 0, halfAcross: 0 }, prop);
      return true;
    };
    const walkIndex = boxIndex<Walk>();
    for (const walk of walks) for (const p of linePatches('path', walk.points, walk.half)) walkIndex.add(patchBox(p), walk);
    const landAt = (x: number, z: number): WaterfrontLand => {
      const s = shoreOf(x, z);
      return input.bankAt(s.along, s.side).land;
    };
    for (const walk of walks) {
      const first = walk.points[0];
      if (first && walk.path) {
        for (const [ex, ez] of [first, walk.points[walk.points.length - 1] ?? first]) {
          const meets = walkIndex.hit(ex, ez, 0.8, walk) !== null;
          if (meets && roll(ex, ez, 82) < 0.5) stand('fingerpost', ex + walk.half + 1.6, ez + walk.half + 0.8, roll(ex, ez, 83) * Math.PI * 2, FINGERPOST_APART_M);
        }
      }
      let since = roll(first?.[0] ?? 0, first?.[1] ?? 0, 84) * 10;
      walk.points.forEach((b, i) => {
        const a = walk.points[i - 1];
        if (!a) return;
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let m = 10 - since; m < len; m += 10) {
          const t = Math.max(0, m) / Math.max(len, 0.01);
          const x = a[0] + (b[0] - a[0]) * t;
          const z = a[1] + (b[1] - a[1]) * t;
          const s = shoreOf(x, z);
          if (s.fromWater > FURNITURE_REACH_M) continue;
          const along: Point = [(b[0] - a[0]) / Math.max(len, 0.01), (b[1] - a[1]) / Math.max(len, 0.01)];
          const { inland } = beside(s.along, s.side, 0);
          // The way's own side away from the water.
          const turn = -along[1] * inland[0] + along[0] * inland[1] >= 0 ? 1 : -1;
          const back: Point = [-along[1] * turn, along[0] * turn];
          const off = (d: number): Point => [x + back[0] * (walk.half + d), z + back[1] * (walk.half + d)];
          const land = landAt(x, z);
          const clearOfWays = (p: Point): boolean => walkIndex.hit(p[0], p[1], 0.5, walk) === null && lotIndex.hit(p[0], p[1], 0.3) === null;
          if (walk.path && s.fromWater < BENCH_REACH_M) {
            const seat = off(1.1);
            if (clearOfWays(seat) && roll(x, z, 85) < 0.5 && stand('bench', seat[0], seat[1], yawFacing(-back[0], -back[1]), BENCH_APART_M) && roll(x, z, 86) < 0.4) {
              const bin: Point = [seat[0] + along[0] * 1.9, seat[1] + along[1] * 1.9];
              stand('bin', bin[0], bin[1], 0, 1);
            }
          }
          if ((walk.path || walk.car) && walk.hard && (land === 'town' || land === 'park')) {
            const post = off(walk.car ? 0.7 : 0.6);
            if (clearOfWays(post)) stand('lamp', post[0], post[1], walk.car ? yawFacing(-back[0], -back[1]) : yawAlong(along[0], along[1]), LAMP_APART_M, walk.car);
          } else if (walk.car && land !== 'town') {
            const post = off(1.6);
            if (clearOfWays(post)) stand('pole', post[0], post[1], yawAlong(back[0], back[1]), POLE_APART_M);
          }
          if (walk.car && roll(x, z, 87) < 0.12) {
            // A few steps on from the lamp or pole that may stand here.
            const side = off(0.8);
            const post: Point = [side[0] + along[0] * 3, side[1] + along[1] * 3];
            const way2 = roll(x, z, 88) < 0.5 ? 1 : -1;
            if (clearOfWays(post)) stand('sign-limit', post[0], post[1], yawFacing(along[0] * way2, along[1] * way2), SIGN_APART_M);
          }
        }
        since = (since + len) % 10;
      });
    }
    for (const lot of lots) {
      const c = Math.cos(lot.yaw);
      const s = Math.sin(lot.yaw);
      const u = lot.halfAlong + 0.8;
      stand('sign-parking', lot.x + c * u, lot.z + s * u, yawFacing(c, s), 4);
    }
  }

  /** What leaves a trail: a spur to the water where anglers sit, and one inland at its end. */
  function trailSpurs(line: readonly Point[], side: Side, run: number, salt: number): void {
    line.forEach(([x, z], i) => {
      if (i === 0 || i === line.length - 1 || cellHash(run * 97 + i, 7, salt) > 0.12) return;
      const s = shoreOf(x, z);
      const { inland } = beside(s.along, side, 0);
      const reach = s.fromWater - 0.5;
      const foot: Point = [x - inland[0] * reach, z - inland[1] * reach];
      patches.push(...linePatches('trail', [[x, z], foot], 0.34));
      // Trodden bare where they stand.
      patches.push(...linePatches('trail', [[foot[0] + inland[0] * 0.3 - inland[1] * 0.8, foot[1] + inland[1] * 0.3 + inland[0] * 0.8], [foot[0] + inland[0] * 0.3 + inland[1] * 0.8, foot[1] + inland[1] * 0.3 - inland[0] * 0.8]], 0.7));
    });
    const end = line[line.length - 1];
    if (!end) return;
    const s = shoreOf(end[0], end[1]);
    const { inland, down } = beside(s.along, side, 0);
    const way = Array.from({ length: 5 }, (_, k): Point => {
      const t = (k + 1) / 5;
      return [end[0] + inland[0] * 45 * t + down[0] * 16 * Math.sqrt(t), end[1] + inland[1] * 45 * t + down[1] * 16 * Math.sqrt(t)];
    });
    const path = [end, ...way];
    if (path.every((b, i) => { const a = path[i - 1]; return !a || (clear(a, b, 0.5) && !lotIndex.hit(b[0], b[1], 2)); })) patches.push(...linePatches('trail', path, TRAIL_HALF_M));
  }

  return { patches, props };
};

/** The line with its corners cut twice (Chaikin), its ends where they were. */
const rounded = (line: readonly Point[]): Point[] => {
  let out = [...line];
  for (let pass = 0; pass < 2; pass += 1) {
    const [first] = out;
    const last = out[out.length - 1];
    if (!first || !last || out.length < 3) return out;
    out = [first, ...out.flatMap((b, i): Point[] => {
      const a = out[i - 1];
      return a ? [[a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]] : [];
    }), last];
  }
  return out;
};

/** The line with a point at least every `step` metres, so it can follow the shore where it is moved. */
const bendable = (points: readonly Point[], step: number): Point[] =>
  points.flatMap((p, i): Point[] => {
    const next = points[i + 1];
    if (!next) return [p];
    const n = Math.max(1, Math.ceil(Math.hypot(next[0] - p[0], next[1] - p[1]) / step));
    return Array.from({ length: n }, (_, k): Point => [p[0] + ((next[0] - p[0]) * k) / n, p[1] + ((next[1] - p[1]) * k) / n]);
  });

/** Where a line from the box's centre along unit `n` leaves it. */
export const wallPoint = (box: Box, n: Point): Point => {
  const c = Math.cos(box.yaw);
  const s = Math.sin(box.yaw);
  const u = Math.abs(n[0] * c + n[1] * s);
  const v = Math.abs(-n[0] * s + n[1] * c);
  const t = Math.min(u > 1e-6 ? box.halfAlong / u : Infinity, v > 1e-6 ? box.halfAcross / v : Infinity);
  return [box.x + n[0] * t, box.z + n[1] * t];
};

const grown = (box: Box, by: number): Box => ({ ...box, halfAlong: box.halfAlong + by, halfAcross: box.halfAcross + by });

/** What a building stands on. `room` is the metres between its wall and the bank. */
const standingGround = (h: GroundHouse, inland: Point, room: number, roll: Roll): GroundPatch[] => {
  const give = (want: number): number => Math.max(0.4, Math.min(want, room));
  if (h.use === 'works') return [boxPatch('asphalt', grown(h, give(5)))];
  if (h.use === 'block') return [boxPatch('paving', grown(h, give(3.4)))];
  if (h.use === 'other') return [boxPatch('gravel', grown(h, give(2)))];
  const out: GroundPatch[] = [boxPatch('bed', grown(h, give(2.4))), boxPatch(roll(h.x, h.z, 21) < 0.6 ? 'paving' : 'gravel', grown(h, Math.min(1.3, give(2.4))))];
  const box = terraceBox(h, inland, room, roll);
  if (box) {
    out.push(boxPatch(roll(h.x, h.z, 25) < 0.75 ? 'paving' : 'gravel', grown(box, 0.35)));
    // A path from it to the garden's gate, towards the river.
    if (room > GATE_ROOM_M && roll(h.x, h.z, 26) < 0.7) {
      const reach = Math.min(room, GATE_PATH_M);
      const from = wallPoint(h, [-inland[0], -inland[1]]);
      out.push(...linePatches('gravel', [from, [from[0] - inland[0] * reach, from[1] - inland[1] * reach]], 0.6));
    }
  }
  return out;
};

/** Blocks this near the bank may have a terrace with tables, and this share of them has, metres. */
const CAFE_REACH_M = 45;
const CAFE_CHANCE = 0.4;
/** The room a home needs before the bank for a gate and the path to it, and that path's length, metres. */
const GATE_ROOM_M = 8;
const GATE_PATH_M = 7.5;

type Roll = (x: number, z: number, salt: number) => number;

/** The terrace to sit on, against whichever wall looks most at the water; null without the room. */
export const terraceBox = (h: GroundHouse, inland: Point, room: number, roll: Roll): Box | null => {
  // A café or a restaurant has a deeper one, at some of the blocks by the water.
  const cafe = h.use === 'block' && room < CAFE_REACH_M && roll(h.x, h.z, 20) < CAFE_CHANCE;
  if (h.use !== 'home' && !cafe) return null;
  const deep = (cafe ? 4.4 : 2.4) + roll(h.x, h.z, 22) * 2.2;
  if (room < deep + 1) return null;
  const c = Math.cos(h.yaw);
  const s = Math.sin(h.yaw);
  const u = -(inland[0] * c + inland[1] * s);
  const v = -(-inland[0] * s + inland[1] * c);
  const long = Math.abs(v) >= Math.abs(u);
  const half = (long ? h.halfAlong : h.halfAcross) * (0.45 + roll(h.x, h.z, 23) * 0.5);
  const off = (long ? h.halfAcross : h.halfAlong) + deep / 2;
  const slide = ((long ? h.halfAlong : h.halfAcross) - half) * (roll(h.x, h.z, 24) * 2 - 1);
  const du = long ? slide : off * Math.sign(u);
  const dv = long ? off * Math.sign(v) : slide;
  return {
    x: h.x + c * du - s * dv,
    z: h.z + s * du + c * dv,
    yaw: h.yaw,
    halfAlong: long ? half : deep / 2,
    halfAcross: long ? deep / 2 : half,
  };
};

/**
 * Planting along a terrace's edge to the river, on the deck, one tile left
 * open for the steps. From the boat a deck is edge-on: a house with only a
 * deck before it seems to stand on bare lawn.
 */
const terraceEdge = (h: GroundHouse, box: Box, lift: number, roll: Roll): GroundProp[] => {
  const c = Math.cos(box.yaw);
  const s = Math.sin(box.yaw);
  const du = (box.x - h.x) * c + (box.z - h.z) * s;
  const dv = -(box.x - h.x) * s + (box.z - h.z) * c;
  // Which of the house's walls the terrace lies along: the one it is wholly outside of.
  const front = Math.abs(dv) > h.halfAcross;
  const [run, deep] = front ? [box.halfAlong, box.halfAcross] : [box.halfAcross, box.halfAlong];
  const out = (deep - SHRUB_OFF_M) * Math.sign(front ? dv : du);
  const tiles = Math.floor((2 * run) / SHRUB_TILE_M);
  const steps = Math.floor(roll(h.x, h.z, 36) * tiles);
  return Array.from({ length: tiles }, (_, k) => k).filter((k) => k !== steps).map((k): GroundProp => {
    const along = (k + 0.5 - tiles / 2) * SHRUB_TILE_M;
    const [u, v] = front ? [along, out] : [out, along];
    const x = box.x + c * u - s * v;
    const z = box.z + s * u + c * v;
    return { what: 'shrubs', x, z, yaw: (front ? yawAlong(c, s) : yawAlong(-s, c)) + (roll(x, z, 35) < 0.5 ? Math.PI : 0), pick: roll(x, z, 34), lift };
  });
};

/** The raised deck of a home's terrace, and the parasol some have on it. */
const terraceOf = (h: GroundHouse, inland: Point, room: number, roll: Roll): GroundProp[] => {
  const box = terraceBox(h, inland, room, roll);
  if (!box) return [];
  const out: GroundProp[] = [];
  const raised = roll(h.x, h.z, 27) < 0.7;
  if (raised) out.push({ what: 'terrace', x: box.x, z: box.z, yaw: -box.yaw, pick: 0, stretch: [box.halfAlong / 2, box.halfAcross / 1.5] });
  out.push(...terraceEdge(h, box, raised ? TERRACE_DECK_M : 0, roll));
  if (h.use === 'block') {
    // Tables under parasols of one colour, the length of it.
    const long = box.halfAlong >= box.halfAcross;
    const run = Math.max(box.halfAlong, box.halfAcross);
    const n = Math.max(1, Math.min(6, Math.floor((2 * run) / 4.2)));
    const c = Math.cos(box.yaw);
    const s = Math.sin(box.yaw);
    for (let k = 0; k < n; k += 1) {
      const t = ((k + 0.5) / n) * 2 * run - run;
      const [u, v] = long ? [t, 0] : [0, t];
      out.push({ what: 'parasol', x: box.x + c * u - s * v, z: box.z + s * u + c * v, yaw: k, pick: roll(h.x, h.z, 30), lift: raised ? TERRACE_DECK_M : 0 });
    }
    return out;
  }
  if (Math.min(box.halfAlong, box.halfAcross) > 1.4 && roll(h.x, h.z, 28) < 0.45) {
    out.push({ what: 'parasol', x: box.x, z: box.z, yaw: roll(h.x, h.z, 29) * Math.PI, pick: roll(h.x, h.z, 30), lift: raised ? TERRACE_DECK_M : 0 });
  }
  return out;
};

/** Shrubs are planted at buildings this near the shore, where their foot can be seen, metres. */
export const SHRUB_REACH_M = 80;
const SHRUB_TILE_M = 3;
const SHRUB_OFF_M = 0.62;

/**
 * Shrub borders along the walls the river sees, with gaps, clear of the
 * terrace and of `doors`, where a drive or a path leaves the wall.
 */
export const shrubsOf = (h: GroundHouse, inland: Point, room: number, doors: readonly Point[], roll: Roll): GroundProp[] => {
  if (h.use === 'works' || room < 1.5) return [];
  const terrace = terraceBox(h, inland, room, roll);
  const c = Math.cos(h.yaw);
  const s = Math.sin(h.yaw);
  const walls: readonly { readonly n: Point; readonly off: number; readonly half: number }[] = [
    { n: [c, s], off: h.halfAlong, half: h.halfAcross },
    { n: [-c, -s], off: h.halfAlong, half: h.halfAcross },
    { n: [-s, c], off: h.halfAcross, half: h.halfAlong },
    { n: [s, -c], off: h.halfAcross, half: h.halfAlong },
  ];
  const share = h.use === 'home' ? 0.72 : 0.5;
  return walls.flatMap(({ n, off, half }): GroundProp[] => {
    if (n[0] * inland[0] + n[1] * inland[1] > 0.35) return [];
    const tiles = Math.floor((2 * half) / SHRUB_TILE_M);
    return Array.from({ length: tiles }, (_, k): GroundProp => {
      const along = (k + 0.5 - tiles / 2) * SHRUB_TILE_M;
      const x = h.x + n[0] * (off + SHRUB_OFF_M) - n[1] * along;
      const z = h.z + n[1] * (off + SHRUB_OFF_M) + n[0] * along;
      return { what: 'shrubs', x, z, yaw: yawAlong(-n[1], n[0]) + (roll(x, z, 35) < 0.5 ? Math.PI : 0), pick: roll(x, z, 34) };
    }).filter((p) => p.pick < share
      && (terrace === null || boxDistance(terrace, p.x, p.z) > 1.4)
      && doors.every((d) => Math.hypot(d[0] - p.x, d[1] - p.z) > 2.6));
  });
};

/** The raised terrace's deck over the ground, metres (`s14-terrace-deck`). */
const TERRACE_DECK_M = 0.34;

/** A car park on the first side of `h` with room for one, the side away from the water first. */
const lotBeside = (h: GroundHouse, inland: Point, free: (x: number, z: number) => boolean): Box | null => {
  const c = Math.cos(h.yaw);
  const s = Math.sin(h.yaw);
  const face = (n: Point, off: number, width: number, yaw: number) => ({ n, off, face: width, yaw, facing: n[0] * inland[0] + n[1] * inland[1] });
  const sides = [
    face([c, s], h.halfAlong, h.halfAcross, h.yaw + Math.PI / 2),
    face([-c, -s], h.halfAlong, h.halfAcross, h.yaw + Math.PI / 2),
    face([-s, c], h.halfAcross, h.halfAlong, h.yaw),
    face([s, -c], h.halfAcross, h.halfAlong, h.yaw),
  ]
    // Beside the building, where the rower sees it, before behind or in front.
    .sort((p, q) => Math.abs(p.facing - 0.1) - Math.abs(q.facing - 0.1));
  for (const depth of [2 * BAY_DEPTH_M + AISLE_M, BAY_DEPTH_M + AISLE_M]) {
    for (const side of sides) {
      const halfAlong = (BAY_M * Math.max(5, Math.min(16, Math.floor((2 * side.face) / BAY_M)))) / 2;
      const out = side.off + 3 + depth / 2;
      const lot: Box = { x: h.x + side.n[0] * out, z: h.z + side.n[1] * out, yaw: side.yaw, halfAlong, halfAcross: depth / 2 };
      const lc = Math.cos(lot.yaw);
      const ls = Math.sin(lot.yaw);
      let ok = true;
      for (let u = -halfAlong; ok && u <= halfAlong; u += Math.max(2, halfAlong / 4)) {
        for (let v = -depth / 2; ok && v <= depth / 2; v += depth / 5) ok = free(lot.x + lc * u - ls * v, lot.z + ls * u + lc * v);
      }
      if (ok) return lot;
    }
  }
  return null;
};

/** Cars in a little over half the bays, along both long sides where the lot is deep enough. */
export const parkedCars = (lot: Box, roll: (x: number, z: number, salt: number) => number): GroundProp[] => {
  const c = Math.cos(lot.yaw);
  const s = Math.sin(lot.yaw);
  const bays = Math.floor((2 * lot.halfAlong) / BAY_M);
  const rows = 2 * lot.halfAcross >= 2 * BAY_DEPTH_M + AISLE_M - 0.5 ? [-1, 1] : 2 * lot.halfAcross >= BAY_DEPTH_M ? [1] : [];
  const out: GroundProp[] = [];
  for (const row of rows) {
    for (let k = 0; k < bays; k += 1) {
      const u = -lot.halfAlong + (k + 0.5) * BAY_M;
      const v = row * (lot.halfAcross - BAY_DEPTH_M / 2);
      const x = lot.x + c * u - s * v;
      const z = lot.z + s * u + c * v;
      if (roll(x, z, 71) > 0.55) continue;
      // Nose in, or backed in.
      const nose = roll(x, z, 72) < 0.75 ? row : -row;
      out.push({ what: 'car', x, z, yaw: yawAlong(-s * nose, c * nose) + (roll(x, z, 73) - 0.5) * 0.06, pick: roll(x, z, 74) });
    }
  }
  return out;
};
