/**
 * `house-grounds` — every building stands on something and can be reached:
 * the ground at its walls, a car park beside a big one, a drive to the
 * nearest way, and a lane behind the homes no mapped way reaches.
 */
import type { Steps } from '../../utils/steps';
import { boxDistance, linePatches, patchBox, surfaced, type PatchKind, type Point } from '../groundPatches';
import { WORK_MAX_M } from '../gradedGround';
import { lotBeside, LOT_CHANCE, LOT_MIN_AREA_M2, LOT_SLOPE_MAX } from './carParks';
import { closest, extentAlong, rayHit, rounded, wallPoint, wallsOf, yawAlong } from './geometry';
import { SHRUB_REACH_M, shrubsOf, standingGround, terraceBox, terraceFits, terraceOf } from './houseTerraces';
import { ROLL } from './rolls';
import { BANK_CLEAR_M, DRIVE_MAX_M, type GroundSite } from './site';
import { planting } from './houseFooting';
import type { GroundHouse, GroundProp, Side } from './types';

/** Buildings further than this from the shore are out of the rower's sight of their ground, metres. */
export const GROUNDS_REACH_M = 130;
/** A drive that leaves a house at a slant is no longer than this, metres. */
export const SLANT_MAX_M = 22;
/** Homes this far apart along the bank share a lane, metres. */
export const LANE_GAP_M = 90;
/** A lane runs on this far past the first and the last home, metres. */
const LANE_PAST_M = 26;
/** Half a home's drive, and half the footpath to a door, metres. */
const DRIVE_HALF_M = 1.45;
const DOOR_PATH_HALF_M = 0.7;
/** A footpath is worth a detour this many times shorter than a street. */
const FOOTPATH_COST = 1.8;

/** A house, with where it stands. `room` is the metres between its wall and the bank. */
interface Plot {
  readonly h: GroundHouse;
  readonly along: number;
  readonly side: Side;
  readonly out: number;
  readonly inland: Point;
  readonly room: number;
}

const plotsOf = ({ input, shoreOf, onLand, beside }: GroundSite): Plot[] =>
  input.houses.flatMap((h) => {
    const s = shoreOf(h.x, h.z);
    if (!(s.fromWater > 0 && s.fromWater < GROUNDS_REACH_M && onLand(s.side))) return [];
    const { inland } = beside(s.along, s.side, 0);
    return [{ h, along: s.along, side: s.side, out: s.distance, inland, room: s.fromWater - extentAlong(h, ...inland) - BANK_CLEAR_M }];
  });

interface Approach {
  readonly from: Point;
  readonly to: Point;
  readonly drivable: boolean;
}

/**
 * The way `h` is reached from: straight out from one of its walls, as
 * drives are laid, else by the shortest line to a way close by.
 */
const reachWay = ({ segments, roll, clear }: GroundSite, h: GroundHouse): Approach | null => {
  const near = segments.near(h.x, h.z, DRIVE_MAX_M + Math.hypot(h.halfAlong, h.halfAcross));
  const slide = roll(h.x, h.z, ROLL.driveSlide) - 0.5;
  const straight = wallsOf(h).flatMap(({ n, off, half }) => {
    // Towards one end of the wall, not at the middle of every house alike.
    const at = slide * Math.max(0, half - 1.6) * 1.4;
    const from: Point = [h.x + n[0] * off - n[1] * at, h.z + n[1] * off + n[0] * at];
    return near.flatMap((way) => {
      const d = rayHit(from, n, way.a, way.b);
      return d === null || d > DRIVE_MAX_M ? [] : [{ from, to: [from[0] + n[0] * d, from[1] + n[1] * d] as const, drivable: way.drivable, cost: way.drivable ? d : d * FOOTPATH_COST }];
    });
  });
  const slanting = near.flatMap((way) => {
    const p = closest(h.x, h.z, way.a, way.b);
    const from = wallPoint(h, [(p.x - h.x) / (p.d || 1), (p.z - h.z) / (p.d || 1)]);
    const d = Math.hypot(p.x - from[0], p.z - from[1]);
    return d > SLANT_MAX_M ? [] : [{ from, to: [p.x, p.z] as const, drivable: way.drivable, cost: 12 + (way.drivable ? d : d * FOOTPATH_COST) }];
  });
  return [...straight, ...slanting].sort((p, q) => p.cost - q.cost).slice(0, 8).find((o) => clear(o.from, o.to, 1.2, h)) ?? null;
};

/** Where a drive or a path leaves each house: no shrub stands there. */
type Doors = Map<GroundHouse, Point[]>;

/** A drive from `from` to `to`, with a car on it more often than not. */
const layDrive = ({ input, patches, props, roll }: GroundSite, doors: Doors, h: GroundHouse, from: Point, to: Point, kind: PatchKind, half: number): void => {
  doors.set(h, [...(doors.get(h) ?? []), from]);
  patches.push(...surfaced(linePatches(kind, [from, to], half), kind === 'asphalt' && h.use === 'home' ? input.streets?.drive : undefined));
  const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
  if (h.use !== 'home' || half < 1.2 || len < 6.5 || roll(h.x, h.z, ROLL.driveCar) > 0.62) return;
  const n: Point = [(to[0] - from[0]) / len, (to[1] - from[1]) / len];
  const nose = 3.1;
  props.push({ what: 'car', x: from[0] + n[0] * nose, z: from[1] + n[1] * nose, yaw: yawAlong(n[0], n[1]) + (roll(h.x, h.z, ROLL.driveCarTurned) < 0.3 ? Math.PI : 0), pick: roll(h.x, h.z, ROLL.driveCarColour) });
};

/** The homes no way reaches, in groups that share a lane. */
const laneGroups = (stranded: readonly Plot[]): Plot[][] => {
  const groups: Plot[][] = [];
  for (const plot of [...stranded].sort((p, q) => p.along - q.along)) {
    const last = groups[groups.length - 1];
    const before = last?.[last.length - 1];
    if (last && before && plot.along - before.along < LANE_GAP_M) last.push(plot);
    else groups.push([plot]);
  }
  return groups;
};

/** A home by itself: a gravel drive leading inland. */
const layLoneDrive = (site: GroundSite, doors: Doors, { h, inland }: Plot): void => {
  const from = wallPoint(h, inland);
  const end = [48, 14].map((m): Point => [from[0] + inland[0] * m, from[1] + inland[1] * m]).find((p) => site.clear(from, p, 1.3, h));
  if (end) layDrive(site, doors, h, from, end, 'gravel', DRIVE_HALF_M);
};

/** The lane's line behind a row of homes, and inland at its end. */
const laneLine = ({ input, beside, houseIndex, lotIndex }: GroundSite, group: readonly Plot[], first: Plot, last: Plot, half: number): Point[] => {
  const { side } = first;
  // Behind the hindmost home near each step, so the lane passes them all.
  const behind = (along: number): number =>
    group.filter((p) => Math.abs(p.along - along) <= LANE_GAP_M / 2).reduce((out, p) => Math.max(out, p.out + extentAlong(p.h, ...p.inland) + 8), 0);
  const from = first.along - LANE_PAST_M;
  const length = last.along + LANE_PAST_M - from;
  const steps = Math.max(2, Math.ceil(length / 14));
  const outs = Array.from({ length: steps + 1 }, (_, k) => behind(from + (length * k) / steps));
  const eased = outs.map((out, k) => {
    const near = outs.slice(Math.max(0, k - 2), k + 3).filter((o) => o > 0);
    return Math.max(out, near.reduce((a, b) => a + b, 0) / Math.max(1, near.length));
  });
  const line = eased.map((out, k): Point => {
    const along = Math.max(0, Math.min(input.lengthM, from + (length * k) / steps));
    // Further back where another house, or a car park, is in the way.
    for (let more = 0; more <= 36; more += 3) {
      const at = beside(along, side, out + more);
      if (!houseIndex.hit(at.x, at.z, half + 4) && !lotIndex.hit(at.x, at.z, half + 1)) return [at.x, at.z];
    }
    const at = beside(along, side, out);
    return [at.x, at.z];
  });
  const end = line[line.length - 1];
  if (!end) return line;
  const { inland, down } = beside(Math.min(input.lengthM, last.along + LANE_PAST_M), side, 0);
  const inlandBy = (m: number, on: number): Point => [end[0] + inland[0] * m + down[0] * on, end[1] + inland[1] * m + down[1] * on];
  return [...line, inlandBy(18, 14), inlandBy(90, 22)];
};

/** The lane behind a row of homes no mapped way reaches, and each one's drive to it. */
const layLane = (site: GroundSite, doors: Doors, group: readonly Plot[]): void => {
  const first = group[0];
  const last = group[group.length - 1];
  if (!first || !last) return;
  if (first === last) {
    layLoneDrive(site, doors, first);
    return;
  }
  const busy = group.length >= 4;
  const half = busy ? 2.4 : 1.8;
  const kind: PatchKind = busy ? 'asphalt' : 'gravel';
  rounded(laneLine(site, group, first, last, half)).forEach((b, i, all) => {
    const a = all[i - 1];
    if (!a || !site.clear(a, b, half)) return;
    site.patches.push(...linePatches(kind, [a, b], half));
    site.addSegment(a, b, true);
    site.walks.push({ points: [a, b], half, car: true, path: false, hard: busy });
  });
  for (const { h } of group) {
    const way = reachWay(site, h);
    if (way) layDrive(site, doors, h, way.from, way.to, site.roll(h.x, h.z, ROLL.driveGround) < 0.6 ? 'gravel' : 'asphalt', DRIVE_HALF_M);
  }
};

/** A free side of a big building for a car park, more often than not; null without. */
const carParkOf = ({ roll, houseIndex, shoreOf, segments, lotIndex, slopeAt }: GroundSite, { h, inland }: Plot) =>
  h.use !== 'home' && 4 * h.halfAlong * h.halfAcross >= LOT_MIN_AREA_M2 && roll(h.x, h.z, ROLL.carPark) < LOT_CHANCE
    ? lotBeside(h, inland, (x, z) => !houseIndex.hit(x, z, 1) && shoreOf(x, z).fromWater > 9 && !segments.hit(x, z, 2.5) && !lotIndex.hit(x, z, 1) && slopeAt(x, z) <= LOT_SLOPE_MAX)
    : null;

export function* layHouseGrounds(site: GroundSite): Steps<void> {
  const { input, patches, props, roll, houseIndex, segments, lotIndex, addLot, inYard, decks } = site;
  const plots = plotsOf(site);
  const doors: Doors = new Map();
  const stranded: Plot[] = [];
  for (const plot of plots) {
    const { h, inland, room } = plot;
    const laid = standingGround(h, inland, room, roll, input.footing).map((p) => (p.kind === 'paving' && input.streets ? { ...p, surface: input.streets.terrace } : p));
    patches.push(...laid);
    for (const p of laid) inYard.set(p, h);
    const deck = terraceBox(h, inland, room, roll);
    if (deck) decks.set(h, deck);
    const isWorked = input.levelledAt?.(h.x, h.z) === true && (!deck || input.levelledAt(deck.x, deck.z));
    if (terraceFits(h, deck, input.groundAt, isWorked ? WORK_MAX_M : 0)) props.push(...terraceOf(h, inland, room, roll, input.footing));
    const lot = carParkOf(site, plot);
    if (lot) addLot(lot);
    const way = reachWay(site, h);
    if (!way) {
      stranded.push(plot);
      continue;
    }
    // Its car park has a way of its own.
    if (lot && way.drivable) continue;
    if (!way.drivable) {
      layDrive(site, doors, h, way.from, way.to, 'path', DOOR_PATH_HALF_M);
      continue;
    }
    const half = h.use === 'works' ? 3 : h.use === 'block' ? 2.4 : DRIVE_HALF_M;
    layDrive(site, doors, h, way.from, way.to, h.use === 'home' && roll(h.x, h.z, ROLL.driveGround) < 0.5 ? 'gravel' : 'asphalt', half);
  }
  yield;
  for (const side of ['left', 'right'] as const) {
    for (const group of laneGroups(stranded.filter((p) => p.side === side))) layLane(site, doors, group);
  }
  // Last, when every drive is laid.
  const standsFree = (h: GroundHouse) => (p: GroundProp): boolean => !houseIndex.hit(p.x, p.z, 0.3, h) && !segments.hit(p.x, p.z, 1.6) && !lotIndex.hit(p.x, p.z, 0.8);
  for (const { h, inland, room } of plots) {
    if (room > SHRUB_REACH_M) continue;
    if (!input.footing) {
      props.push(...shrubsOf(h, inland, room, doors.get(h) ?? [], roll).filter(standsFree(h)));
      continue;
    }
    // `house-footing` — a bed is laid only under the plants that still stand.
    const planted = planting(h, inland, room, doors.get(h) ?? [], roll, input.footing, terraceBox(h, inland, room, roll));
    const kept = planted.props.filter(standsFree(h));
    props.push(...kept);
    patches.push(...planted.beds.filter((b) => kept.some((p) => boxDistance(patchBox(b), p.x, p.z) < 0.6)));
  }
}
