/**
 * `way-furniture` — what stands along the ways, where the rower can see it:
 * benches to sit and watch the river from, a bin by some of them, lamps where
 * the town is, a fingerpost where a path meets another way, signs by the
 * streets and at the car parks, and a line of poles along a country lane.
 */
import { boxIndex, linePatches, patchBox, type BoxIndex, type GroundPatch, type PatchKind, type Point } from '../groundPatches';
import { yawAlong, yawFacing } from './geometry';
import { ROLL } from './rolls';
import { BANK_CLEAR_M, type GroundSite, type ShorePoint, type Walk } from './site';
import type { GroundProp } from './types';

/** Furniture further than this from the shore is not in the rower's sight, metres. */
export const FURNITURE_REACH_M = 60;
/** A bench this near the shore looks at the river, metres. */
export const BENCH_REACH_M = 22;
/** No two of a kind stand nearer each other than this, metres. */
export const BENCH_APART_M = 45;
export const LAMP_APART_M = 30;
const POLE_APART_M = 40;
const SIGN_APART_M = 110;
const FINGERPOST_APART_M = 40;
/** And this far from anything else that stands there. */
const PROP_CLEAR_M = 1.2;
/** What people walk and drive on: nothing stands on it. A pavement or a paved yard has room for a lamp. */
const KEPT_FREE: readonly PatchKind[] = ['path', 'gravel', 'asphalt', 'road', 'lot'];
const WAY_CLEAR_M = 0.15;
/** A fingerpost stands this far off its path's edge, at the first of these many metres back from the end that is free. */
const FINGERPOST_OFF_M = 0.8;
const FINGERPOST_BACK_M = [1.5, 3, 5, 8] as const;
/** A way is looked at for something to stand by it every this many metres. */
const STATION_M = 10;

interface Placing {
  readonly what: GroundProp['what'];
  readonly at: Point;
  readonly yaw: number;
  readonly apartM: number;
  readonly street?: boolean;
}

/** Stands things on the site, each clear of the others, the houses and the ways; tells whether it stood. */
const standing = ({ shoreOf, houseIndex, patches, props, roll }: GroundSite) => {
  const ways = boxIndex<GroundPatch>();
  for (const p of patches) if (KEPT_FREE.includes(p.kind)) ways.add(patchBox(p), p);
  const taken = boxIndex<GroundProp>();
  const ofKind = new Map<GroundProp['what'], BoxIndex<GroundProp>>();
  return ({ what, at: [x, z], yaw, apartM, street }: Placing): boolean => {
    if (taken.hit(x, z, PROP_CLEAR_M) || ofKind.get(what)?.hit(x, z, apartM) || houseIndex.hit(x, z, 1.2) || ways.hit(x, z, WAY_CLEAR_M)) return false;
    const { fromWater } = shoreOf(x, z);
    if (fromWater < BANK_CLEAR_M - 1 || fromWater > FURNITURE_REACH_M) return false;
    const prop: GroundProp = { what, x, z, yaw, pick: roll(x, z, ROLL.propPick), ...(street === true ? { street: true as const } : {}) };
    props.push(prop);
    const own = ofKind.get(what) ?? boxIndex<GroundProp>();
    ofKind.set(what, own);
    for (const index of [taken, own]) index.add({ x, z, yaw: 0, halfAlong: 0, halfAcross: 0 }, prop);
    return true;
  };
};

/** A place on a way: its direction, its side away from the water, and where the shore is. */
interface Station {
  readonly x: number;
  readonly z: number;
  readonly along: Point;
  readonly back: Point;
  readonly shore: ShorePoint;
}

/** The walk's stations in the rower's sight, every {@link STATION_M} from `phase` on. */
const stationsOf = ({ shoreOf, beside }: GroundSite, { points }: Walk, phase: number): Station[] => {
  let since = phase;
  return points.flatMap((b, i) => {
    const a = points[i - 1];
    if (!a) return [];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const along: Point = [(b[0] - a[0]) / Math.max(len, 0.01), (b[1] - a[1]) / Math.max(len, 0.01)];
    const out: Station[] = [];
    for (let m = STATION_M - since; m < len; m += STATION_M) {
      const t = Math.max(0, m) / Math.max(len, 0.01);
      const x = a[0] + (b[0] - a[0]) * t;
      const z = a[1] + (b[1] - a[1]) * t;
      const shore = shoreOf(x, z);
      if (shore.fromWater > FURNITURE_REACH_M) continue;
      const { inland } = beside(shore.along, shore.side, 0);
      const turn = -along[1] * inland[0] + along[0] * inland[1] >= 0 ? 1 : -1;
      out.push({ x, z, along, back: [-along[1] * turn, along[0] * turn], shore });
    }
    since = (since + len) % STATION_M;
    return out;
  });
};

export const furnishWays = (site: GroundSite): void => {
  const { input, roll, walks, lots, lotIndex } = site;
  const stand = standing(site);
  const walkIndex = boxIndex<Walk>();
  for (const walk of walks) for (const p of linePatches('path', walk.points, walk.half)) walkIndex.add(patchBox(p), walk);

  /** One beside the path, near each end that meets another way. */
  const fingerposts = (walk: Walk): void => {
    for (const [end, next] of [[walk.points[0], walk.points[1]], [walk.points.at(-1), walk.points.at(-2)]]) {
      if (!end || !next || walkIndex.hit(end[0], end[1], 0.8, walk) === null || roll(end[0], end[1], ROLL.fingerpost) >= 0.5) continue;
      const len = Math.hypot(next[0] - end[0], next[1] - end[1]) || 1;
      const back: Point = [(next[0] - end[0]) / len, (next[1] - end[1]) / len];
      const off = walk.half + FINGERPOST_OFF_M;
      const yaw = roll(end[0], end[1], ROLL.fingerpostYaw) * Math.PI * 2;
      FINGERPOST_BACK_M.filter((m) => m <= len)
        .flatMap((m) => [off, -off].map((o): Point => [end[0] + back[0] * m - back[1] * o, end[1] + back[1] * m + back[0] * o]))
        .some((at) => stand({ what: 'fingerpost', at, yaw, apartM: FINGERPOST_APART_M }));
    }
  };

  const furnishStation = (walk: Walk, { x, z, along, back, shore }: Station): void => {
    /** `d` metres off the way's edge, on its side away from the water. */
    const off = (d: number): Point => [x + back[0] * (walk.half + d), z + back[1] * (walk.half + d)];
    const clearOfWays = (p: Point): boolean => walkIndex.hit(p[0], p[1], 0.5, walk) === null && lotIndex.hit(p[0], p[1], 0.3) === null;
    const { land } = input.bankAt(shore.along, shore.side);
    if (walk.path && shore.fromWater < BENCH_REACH_M) {
      const seat = off(1.1);
      const sat = roll(x, z, ROLL.bench) < 0.5 && clearOfWays(seat) && stand({ what: 'bench', at: seat, yaw: yawFacing(-back[0], -back[1]), apartM: BENCH_APART_M });
      if (sat && roll(x, z, ROLL.bin) < 0.4) stand({ what: 'bin', at: [seat[0] + along[0] * 1.9, seat[1] + along[1] * 1.9], yaw: 0, apartM: 1 });
    }
    if ((walk.path || walk.car) && walk.hard && (land === 'town' || land === 'park')) {
      const post = off(walk.car ? 0.7 : 0.6);
      if (clearOfWays(post)) stand({ what: 'lamp', at: post, yaw: walk.car ? yawFacing(-back[0], -back[1]) : yawAlong(along[0], along[1]), apartM: LAMP_APART_M, street: walk.car });
    } else if (walk.car && land !== 'town') {
      const post = off(1.6);
      if (clearOfWays(post)) stand({ what: 'pole', at: post, yaw: yawAlong(back[0], back[1]), apartM: POLE_APART_M });
    }
    if (walk.car && roll(x, z, ROLL.limitSign) < 0.12) {
      // A few steps on from the lamp or pole that may stand here.
      const side = off(0.8);
      const post: Point = [side[0] + along[0] * 3, side[1] + along[1] * 3];
      const facing = roll(x, z, ROLL.limitSignFacing) < 0.5 ? 1 : -1;
      if (clearOfWays(post)) stand({ what: 'sign-limit', at: post, yaw: yawFacing(along[0] * facing, along[1] * facing), apartM: SIGN_APART_M });
    }
  };

  for (const walk of walks) {
    const first = walk.points[0];
    if (!first) continue;
    if (walk.path) fingerposts(walk);
    for (const station of stationsOf(site, walk, roll(first[0], first[1], ROLL.walkPhase) * STATION_M)) furnishStation(walk, station);
  }
  for (const lot of lots) {
    const c = Math.cos(lot.yaw);
    const s = Math.sin(lot.yaw);
    // At one end, or at the other where a way runs past the first.
    const u = lot.halfAlong + 0.8;
    [1, -1].some((end) => stand({ what: 'sign-parking', at: [lot.x + c * u * end, lot.z + s * u * end], yaw: yawFacing(c * end, s * end), apartM: 4 }));
  }
};
