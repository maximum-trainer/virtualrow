/** `house-grounds` — what lies and grows against a building's walls: its bed, its terrace, its shrubs. */
import { boxDistance, boxPatch, linePatches, type Box, type GroundPatch, type Point } from '../groundPatches';
import { grown, wallPoint, wallsOf, yawAlong } from './geometry';
import { ROLL } from './rolls';
import { standingHeight } from '../terrainStanding';
import { footingStrips, plantRun, type HouseFooting } from './houseFooting';
import type { GroundHeight, GroundHouse, GroundProp, Roll } from './types';

/**
 * What a building stands on. `room` is the metres between its wall and the
 * bank. With `footing` (`house-footing`) a home stands in a narrow strip
 * along each wall instead of a ring in a bed all round it.
 */
export const standingGround = (h: GroundHouse, inland: Point, room: number, roll: Roll, footing?: HouseFooting): GroundPatch[] => {
  const give = (want: number): number => Math.max(0.4, Math.min(want, room));
  if (h.use === 'works') return [boxPatch('asphalt', grown(h, give(5)))];
  if (h.use === 'block') return [boxPatch('paving', grown(h, give(3.4)))];
  if (h.use === 'other') return [boxPatch('gravel', grown(h, give(2)))];
  const out: GroundPatch[] = footing
    ? footingStrips(h, footing, room, roll)
    : [boxPatch('bed', grown(h, give(2.4))), boxPatch(roll(h.x, h.z, ROLL.homeRing) < 0.6 ? 'paving' : 'gravel', grown(h, Math.min(1.3, give(2.4))))];
  const box = terraceBox(h, inland, room, roll);
  if (box) {
    out.push(boxPatch(roll(h.x, h.z, ROLL.terraceGround) < 0.75 ? 'paving' : 'gravel', grown(box, 0.35)));
    // A path from it to the garden's gate, towards the river.
    if (room > GATE_ROOM_M && roll(h.x, h.z, ROLL.gatePath) < 0.7) {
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

/** The terrace to sit on, against whichever wall looks most at the water; null without the room. */
export const terraceBox = (h: GroundHouse, inland: Point, room: number, roll: Roll): Box | null => {
  // A café or a restaurant has a deeper one, at some of the blocks by the water.
  const cafe = h.use === 'block' && room < CAFE_REACH_M && roll(h.x, h.z, ROLL.cafe) < CAFE_CHANCE;
  if (h.use !== 'home' && !cafe) return null;
  const deep = (cafe ? 4.4 : 2.4) + roll(h.x, h.z, ROLL.terraceDepth) * 2.2;
  if (room < deep + 1) return null;
  const c = Math.cos(h.yaw);
  const s = Math.sin(h.yaw);
  const u = -(inland[0] * c + inland[1] * s);
  const v = -(-inland[0] * s + inland[1] * c);
  const long = Math.abs(v) >= Math.abs(u);
  const half = (long ? h.halfAlong : h.halfAcross) * (0.45 + roll(h.x, h.z, ROLL.terraceWidth) * 0.5);
  const off = (long ? h.halfAcross : h.halfAlong) + deep / 2;
  const slide = ((long ? h.halfAlong : h.halfAcross) - half) * (roll(h.x, h.z, ROLL.terraceSlide) * 2 - 1);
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
  const steps = Math.floor(roll(h.x, h.z, ROLL.terraceSteps) * tiles);
  return Array.from({ length: tiles }, (_, k) => k).filter((k) => k !== steps).map((k): GroundProp => {
    const along = (k + 0.5 - tiles / 2) * SHRUB_TILE_M;
    const [u, v] = front ? [along, out] : [out, along];
    const x = box.x + c * u - s * v;
    const z = box.z + s * u + c * v;
    return { what: 'shrubs', x, z, yaw: (front ? yawAlong(c, s) : yawAlong(-s, c)) + (roll(x, z, ROLL.shrubTurned) < 0.5 ? Math.PI : 0), pick: roll(x, z, ROLL.shrubPick), lift };
  });
};

/** A raised terrace is built where the ground is this far under the house's floor at most, metres; its deck covers a little more. */
export const TERRACE_DROP_MAX_M = 1.4;
const TERRACE_CUT_MAX_M = 0.3;


/** Whether a terrace at the floor's height meets the land round it, worked by up to `workM`: no deck on stilts, none in the hillside. */
export const terraceFits = (h: GroundHouse, box: Box | null, groundAt: GroundHeight | undefined, workM: number): boolean => {
  if (!groundAt || !box) return true;
  const floor = standingHeight({ groundHeightAt: groundAt }, h.x, h.z, Math.hypot(h.halfAlong, h.halfAcross));
  const c = Math.cos(box.yaw);
  const s = Math.sin(box.yaw);
  return [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]].every(([i = 0, j = 0]) => {
    const [u, v] = [i * box.halfAlong, j * box.halfAcross];
    const over = floor - groundAt(box.x + c * u - s * v, box.z + s * u + c * v);
    return over <= TERRACE_DROP_MAX_M + workM && over >= -TERRACE_CUT_MAX_M - workM;
  });
};

/**
 * `house-footing` — a terrace's edge to the river planted as a wall is: bare,
 * a clipped hedge or a few plants, none where its steps go down.
 */
const terraceBorder = (h: GroundHouse, box: Box, lift: number, roll: Roll): GroundProp[] => {
  const c = Math.cos(box.yaw);
  const s = Math.sin(box.yaw);
  const du = (box.x - h.x) * c + (box.z - h.z) * s;
  const dv = -(box.x - h.x) * s + (box.z - h.z) * c;
  const front = Math.abs(dv) > h.halfAcross;
  const [run, deep] = front ? [box.halfAlong, box.halfAcross] : [box.halfAcross, box.halfAlong];
  const sign = Math.sign(front ? dv : du) || 1;
  // Outwards from the house, and along the edge.
  const n: Point = front ? [-s * sign, c * sign] : [c * sign, s * sign];
  const t: Point = [-n[1], n[0]];
  const back = deep - TERRACE_BORDER_M;
  const steps = (roll(h.x, h.z, ROLL.terraceSteps) * 2 - 1) * Math.max(0, run - 1);
  const stepsAt: Point = [box.x + n[0] * deep + t[0] * steps, box.z + n[1] * deep + t[1] * steps];
  return plantRun(
    { x: box.x + n[0] * back, z: box.z + n[1] * back, t, n, half: run },
    (x, z, reach) => Math.hypot(x - stepsAt[0], z - stepsAt[1]) > reach + 0.9,
    roll,
    { bare: 0.35, hedge: 0.3 },
    lift,
  ).props;
};
/** The plants on a terrace's edge stand within this of it, metres. */
const TERRACE_BORDER_M = 1.2;

/** The raised deck of a home's terrace, and the parasol some have on it. */
export const terraceOf = (h: GroundHouse, inland: Point, room: number, roll: Roll, footing?: HouseFooting): GroundProp[] => {
  const box = terraceBox(h, inland, room, roll);
  if (!box) return [];
  const out: GroundProp[] = [];
  const raised = roll(h.x, h.z, ROLL.terraceRaised) < 0.7;
  const level = (props: readonly GroundProp[]): GroundProp[] =>
    raised ? props.map((p) => ({ ...p, house: [h.x, h.z, Math.hypot(h.halfAlong, h.halfAcross)] })) : [...props];
  if (raised) out.push({ what: 'terrace', x: box.x, z: box.z, yaw: -box.yaw, pick: 0, stretch: [box.halfAlong / 2, box.halfAcross / 1.5] });
  out.push(...(footing ? terraceBorder(h, box, raised ? TERRACE_DECK_M : 0, roll) : terraceEdge(h, box, raised ? TERRACE_DECK_M : 0, roll)));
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
      out.push({ what: 'parasol', x: box.x + c * u - s * v, z: box.z + s * u + c * v, yaw: k, pick: roll(h.x, h.z, ROLL.parasolColour), lift: raised ? TERRACE_DECK_M : 0 });
    }
    return level(out);
  }
  if (Math.min(box.halfAlong, box.halfAcross) > 1.4 && roll(h.x, h.z, ROLL.parasol) < 0.45) {
    out.push({ what: 'parasol', x: box.x, z: box.z, yaw: roll(h.x, h.z, ROLL.parasolYaw) * Math.PI, pick: roll(h.x, h.z, ROLL.parasolColour), lift: raised ? TERRACE_DECK_M : 0 });
  }
  return level(out);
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
  const share = h.use === 'home' ? 0.72 : 0.5;
  return wallsOf(h).flatMap(({ n, off, half }): GroundProp[] => {
    if (n[0] * inland[0] + n[1] * inland[1] > 0.35) return [];
    const tiles = Math.floor((2 * half) / SHRUB_TILE_M);
    return Array.from({ length: tiles }, (_, k): GroundProp => {
      const along = (k + 0.5 - tiles / 2) * SHRUB_TILE_M;
      const x = h.x + n[0] * (off + SHRUB_OFF_M) - n[1] * along;
      const z = h.z + n[1] * (off + SHRUB_OFF_M) + n[0] * along;
      return { what: 'shrubs', x, z, yaw: yawAlong(-n[1], n[0]) + (roll(x, z, ROLL.shrubTurned) < 0.5 ? Math.PI : 0), pick: roll(x, z, ROLL.shrubPick) };
    }).filter((p) => p.pick < share
      && (terrace === null || boxDistance(terrace, p.x, p.z) > 1.4)
      && doors.every((d) => Math.hypot(d[0] - p.x, d[1] - p.z) > 2.6));
  });
};

/** The raised terrace's deck over the ground, metres (`s14-terrace-deck`). */
const TERRACE_DECK_M = 0.34;
