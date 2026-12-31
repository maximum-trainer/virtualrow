/**
 * The site the ground's planners work on, one after another: the course and
 * its shore, the houses that stand there, and what has been laid so far.
 * Each planner reads what the ones before it laid and adds its own.
 */
import { boxIndex, type Box, type BoxIndex, type GroundPatch, type Point } from '../groundPatches';
import { nearestAlongCourse } from '../horizonRelief';
import { cellHash } from '../seededRandom';
import { courseFrame } from './geometry';
import type { GroundHeight, GroundHouse, GroundPlanInput, GroundProp, Roll, Side } from './types';

/** Ground this near the water is bank, not garden: nothing is laid on it but a path to the water, metres. */
export const BANK_CLEAR_M = 2.4;
/** A drive is no longer than this; past it the home is given a lane instead, metres. */
export const DRIVE_MAX_M = 60;
/** An invented drive or lane climbs no steeper than this, metres a metre. */
export const DRIVE_SLOPE_MAX = 0.3;

/** A stretch of way to furnish. */
export interface Walk {
  readonly points: readonly Point[];
  readonly half: number;
  readonly car: boolean;
  readonly path: boolean;
  readonly hard: boolean;
}

/** One straight piece of a way, to be reached or kept clear of. */
export interface WaySegment {
  readonly a: Point;
  readonly b: Point;
  /** Cars use it. */
  readonly drivable: boolean;
}

/** Where a point lies: metres from the course and along it, its bank, and metres from the drawn shore, negative on the water. */
export interface ShorePoint {
  readonly distance: number;
  readonly along: number;
  readonly side: Side;
  readonly fromWater: number;
}

export interface GroundSite {
  readonly input: GroundPlanInput;
  readonly beside: ReturnType<typeof courseFrame>['beside'];
  readonly shoreOf: (x: number, z: number) => ShorePoint;
  /** Whether that bank has land on it. */
  readonly onLand: (side: Side) => boolean;
  readonly roll: Roll;
  readonly houseIndex: BoxIndex<GroundHouse>;
  /** The ground's steepness, metres a metre; 0 on flat land. */
  readonly slopeAt: (x: number, z: number) => number;
  /** Whether a straight way `half` wide from a to b is clear of every house but `own`, of the water, and of steep ground. */
  readonly clear: (a: Point, b: Point, half: number, own?: GroundHouse) => boolean;
  readonly segments: BoxIndex<WaySegment>;
  readonly addSegment: (a: Point, b: Point, drivable: boolean) => void;
  readonly walks: Walk[];
  readonly lots: readonly Box[];
  readonly lotIndex: BoxIndex<Box>;
  readonly addLot: (lot: Box) => void;
  readonly patches: GroundPatch[];
  readonly props: GroundProp[];
  /** What is laid round a house, level with its floor and not a way, with the house. */
  readonly inYard: Map<GroundPatch, Box>;
  /** The terrace each house has room for. */
  readonly decks: Map<GroundHouse, Box>;
}

/** The ground's steepness at (x, z), metres a metre, over four metres. */
const slopeOf = (groundAt: GroundHeight | undefined) => (x: number, z: number): number =>
  groundAt ? Math.hypot(groundAt(x + 2, z) - groundAt(x - 2, z), groundAt(x, z + 2) - groundAt(x, z - 2)) / 4 : 0;


export const groundSite = (input: GroundPlanInput): GroundSite => {
  const { course, halfWidthAt, landSide } = input;
  const shoreOf = (x: number, z: number): ShorePoint => {
    const near = nearestAlongCourse(course, x, z);
    return { ...near, fromWater: near.distance - halfWidthAt(near.along, near.side) };
  };
  const slopeAt = slopeOf(input.groundAt);
  const houseIndex = boxIndex<GroundHouse>();
  for (const h of input.houses) houseIndex.add(h, h);
  const segments = boxIndex<WaySegment>();
  const lots: Box[] = [];
  const lotIndex = boxIndex<Box>();
  return {
    input,
    beside: courseFrame(course).beside,
    shoreOf,
    onLand: (side) => landSide === undefined || side === landSide,
    roll: (x, z, salt) => cellHash(Math.round(x * 2), Math.round(z * 2), salt),
    houseIndex,
    slopeAt,
    clear: (a, b, half, own) => {
      const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2));
      for (let k = 0; k <= steps; k += 1) {
        const x = a[0] + ((b[0] - a[0]) * k) / steps;
        const z = a[1] + ((b[1] - a[1]) * k) / steps;
        if (houseIndex.hit(x, z, half + 0.3, own) || shoreOf(x, z).fromWater < BANK_CLEAR_M || slopeAt(x, z) > DRIVE_SLOPE_MAX) return false;
      }
      return true;
    },
    segments,
    addSegment: (a, b, drivable) =>
      segments.add({ x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, yaw: Math.atan2(b[1] - a[1], b[0] - a[0]), halfAlong: Math.hypot(b[0] - a[0], b[1] - a[1]) / 2, halfAcross: 0 }, { a, b, drivable }),
    walks: [],
    lots,
    lotIndex,
    addLot: (lot) => {
      lots.push(lot);
      lotIndex.add(lot, lot);
    },
    patches: [],
    props: [],
    inYard: new Map(),
    decks: new Map(),
  };
};
