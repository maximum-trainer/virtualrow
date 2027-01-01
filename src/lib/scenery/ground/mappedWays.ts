/**
 * `mapped-ways`, `regional-streets` — the map's streets, paths and car parks
 * where they run, moved off the drawn water, and a pavement along the
 * streets with buildings on them.
 */
import { densified, thinLine, wayPoints, type GroundWay } from '../../utils/groundWays';
import { fitFootprint } from '../footprintFit';
import { boxIndex, linePatches, patchBox, surfaced, WALK_M, type Box, type BoxIndex, type GroundPatch, type PatchKind, type Point } from '../groundPatches';
import { extentAlong } from './geometry';
import { BANK_CLEAR_M, type GroundSite } from './site';

/** A bridge's ramp runs this far inland, and its road lies within this of where it crosses, metres. */
export const RAMP_M = 75;
export const RAMP_REACH_M = 22;
/** A street has a pavement where a building stands this near its edge, metres. */
export const WALK_HOUSE_M = 22;
/** A way is laid in steps no longer than this, so it can follow the shore where it is moved, metres. */
const WAY_STEP_M = 12;
/** A way further out on the water than this crosses it and ends at the bank; nearer, it is moved onto it, metres. */
const AFLOAT_M = 10;
/** A mapped car park narrower than this has no room for a car, metres each side of its middle. */
const LOT_MIN_HALF_M = 2.5;

const WAY_LOOK: Readonly<Record<Exclude<GroundWay['kind'], 'parking'>, { readonly half: number; readonly hard: PatchKind; readonly soft: PatchKind }>> = {
  foot: { half: 1, hard: 'path', soft: 'gravel' },
  cycle: { half: 1.4, hard: 'path', soft: 'gravel' },
  track: { half: 1.5, hard: 'gravel', soft: 'gravel' },
  lane: { half: 2.6, hard: 'asphalt', soft: 'gravel' },
  road: { half: 3.7, hard: 'road', soft: 'asphalt' },
};

interface Street {
  readonly points: readonly Point[];
  readonly half: number;
}

const layMappedLot = ({ shoreOf, beside, onLand, addLot }: GroundSite, points: readonly Point[]): void => {
  const box = fitFootprint(points);
  const lot: Box = { x: box.x, z: box.z, yaw: box.yaw, halfAlong: box.halfWidth, halfAcross: box.halfDepth };
  const s = shoreOf(lot.x, lot.z);
  const fromBank = s.fromWater - extentAlong(lot, ...beside(s.along, s.side, 0).inland);
  if (Math.min(lot.halfAlong, lot.halfAcross) >= LOT_MIN_HALF_M && fromBank >= BANK_CLEAR_M && onLand(s.side)) addLot(lot);
};

/** The way's runs on dry land: moved onto the bank where the drawn shore covers it a little, cut where it crosses the water or climbs a bridge's ramp. */
const runsOnLand = ({ input, shoreOf, beside, onLand }: GroundSite, points: readonly Point[], half: number, street: boolean): Point[][] => {
  const { crossings, halfWidthAt } = input;
  const fine = densified(points, WAY_STEP_M);
  /** The approach to a bridge lies on the bridge's ramp, not on the lawn beside it. */
  const onRamp = (i: number, s: ReturnType<typeof shoreOf>): boolean => {
    const here = fine[i];
    const next = fine[i + 1] ?? fine[i - 1];
    if (!street || !here || !next || s.fromWater >= RAMP_M || crossings?.some((c) => Math.abs(c - s.along) < RAMP_REACH_M) !== true) return false;
    const { down } = beside(s.along, s.side, 0);
    const dx = next[0] - here[0];
    const dz = next[1] - here[1];
    return Math.abs(dx * -down[1] + dz * down[0]) / (Math.hypot(dx, dz) || 1) > 0.6;
  };
  const runs: Point[][] = [[]];
  fine.forEach(([x, z], i) => {
    const s = shoreOf(x, z);
    if (onRamp(i, s) || !onLand(s.side) || s.fromWater < -AFLOAT_M) {
      runs.push([]);
      return;
    }
    const run = runs[runs.length - 1];
    if (s.fromWater >= BANK_CLEAR_M + half) {
      run?.push([x, z]);
      return;
    }
    const at = beside(s.along, s.side, halfWidthAt(s.along, s.side) + BANK_CLEAR_M + half);
    // Off this leg's water it may lie on another's, where the course comes back past itself.
    if (shoreOf(at.x, at.z).fromWater > half) run?.push([at.x, at.z]);
    else runs.push([]);
  });
  return runs.filter((run) => run.length > 1);
};

/** A pavement each side of a street with buildings on it, under the street's own box; none where the map has the footway itself. */
const layPavement = ({ input, patches, houseIndex, shoreOf }: GroundSite, { points, half }: Street, footways: BoxIndex<GroundPatch>): void => {
  let run: Point[] = [];
  const flush = (): void => {
    patches.push(...surfaced(linePatches('walk', thinLine(run, 0.3), half + WALK_M), input.streets?.pavement));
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
};

export const layMappedWays = (site: GroundSite): void => {
  const { input, patches, walks, addSegment } = site;
  const footways = boxIndex<GroundPatch>();
  const streets: Street[] = [];
  for (const way of input.ways) {
    const points = wayPoints(way);
    if (way.kind === 'parking') {
      layMappedLot(site, points);
      continue;
    }
    const look = WAY_LOOK[way.kind];
    const half = Math.max(0.5, Math.min(7, way.widthM !== undefined ? way.widthM / 2 : look.half));
    const street = way.kind === 'lane' || way.kind === 'road';
    const surface = way.surface ?? (way.kind === 'lane' && way.hard ? input.streets?.lane : undefined);
    for (const run of runsOnLand(site, points, half, street)) {
      const drawn = linePatches(way.hard ? look.hard : look.soft, run, half);
      patches.push(...surfaced(drawn, input.streets ? surface : undefined));
      if (way.kind === 'foot') for (const p of drawn) footways.add(patchBox(p), p);
      if (street && way.hard && way.service !== true) streets.push({ points: run, half });
      walks.push({ points: run, half, car: street, path: way.kind === 'foot' || way.kind === 'cycle', hard: way.hard });
      run.forEach((b, i) => {
        const a = run[i - 1];
        if (a) addSegment(a, b, street || way.kind === 'track');
      });
    }
  }
  if (input.streets) for (const street of streets) layPavement(site, street, footways);
};
