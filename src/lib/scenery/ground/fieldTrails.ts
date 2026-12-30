/**
 * `field-trails` — the line people wear along a natural bank no path was
 * built on, its spurs to the water where anglers sit, and its way inland.
 */
import type { WaterfrontLand } from '../../utils/waterfronts';
import { linePatches, type Point } from '../groundPatches';
import { cellHash } from '../seededRandom';
import { ROLL } from './rolls';
import type { GroundSite } from './site';
import type { Side } from './types';

/** The share of a bank's stretches with a trail worn along them, by its land; land not named has none. */
export const TRAIL_SHARE: Readonly<Partial<Record<WaterfrontLand, number>>> = {
  park: 0.85, verge: 0.6, meadow: 0.5, wood: 0.4, unknown: 0.35, bare: 0.2,
};
/** A trail's stretches, metres of bank, and how many metres from the water it wanders between. */
export const TRAIL_RUN_M = 240;
export const TRAIL_INSET_M: readonly [number, number] = [3.4, 7.5];
const TRAIL_STEP_M = 8;
const TRAIL_HALF_M = 0.6;
/** Two steps further apart than this lie either side of a sharp bend: a line between them would cut across the water, metres. */
const TRAIL_LEAP_M = 2 * TRAIL_STEP_M;
/** A mapped path this near the water does the trail's job, metres. */
const TRAIL_PATH_CLEAR_M = 24;
/** No trail within this of a home's wall: that is its garden, metres. */
const TRAIL_HOUSE_CLEAR_M = 14;
/** The share of a trail's steps with a spur to the water. */
const SPUR_SHARE = 0.12;
const SPUR_HALF_M = 0.34;

/** What each stretch of bank rolls for: whether it is worn, how the trail wanders, and where its spurs are. */
const STRETCH = { worn: 1, slowWander: 3, quickWander: 4, spur: 7 } as const;

const wanderOf = (run: number, salt: number) => (along: number): number => {
  const slow = Math.sin(along / 37 + cellHash(run, STRETCH.slowWander, salt) * 6) * 0.5 + 0.5;
  const quick = Math.sin(along / 11 + cellHash(run, STRETCH.quickWander, salt) * 6) * 0.25;
  return TRAIL_INSET_M[0] + (TRAIL_INSET_M[1] - TRAIL_INSET_M[0]) * Math.max(0, Math.min(1, slow + quick));
};

/** The stretch's worn lines: broken where the bank is built, a path or a garden is near, or another leg's water. */
const wornLines = ({ input, beside, shoreOf, segments, houseIndex, lotIndex }: GroundSite, side: Side, run: number, salt: number): Point[][] => {
  const { lengthM, halfWidthAt, bankAt } = input;
  const share = cellHash(run, STRETCH.worn, salt);
  const inset = wanderOf(run, salt);
  const lines: Point[][] = [[]];
  const from = run * TRAIL_RUN_M;
  for (let along = from; along <= Math.min(lengthM, from + TRAIL_RUN_M) + 1e-6; along += TRAIL_STEP_M) {
    const bank = bankAt(along, side);
    const at = beside(along, side, halfWidthAt(along, side) + inset(along));
    const worn = bank.kind === 'soft' && share < (TRAIL_SHARE[bank.land] ?? 0)
      && !segments.hit(at.x, at.z, TRAIL_PATH_CLEAR_M)
      && !houseIndex.hit(at.x, at.z, TRAIL_HOUSE_CLEAR_M)
      && !lotIndex.hit(at.x, at.z, 5)
      && shoreOf(at.x, at.z).fromWater > 1.2;
    const before = lines[lines.length - 1]?.at(-1);
    if (!worn || (before && Math.hypot(at.x - before[0], at.z - before[1]) > TRAIL_LEAP_M)) lines.push([]);
    if (worn) lines[lines.length - 1]?.push([at.x, at.z]);
  }
  return lines.filter((line) => line.length >= 5);
};

/** A spur to the water where anglers sit, trodden bare where they stand. */
const laySpur = ({ patches, shoreOf, beside }: GroundSite, [x, z]: Point): void => {
  // The nearest water, which may be another leg's.
  const s = shoreOf(x, z);
  const { inland } = beside(s.along, s.side, 0);
  const reach = s.fromWater - 0.5;
  const foot: Point = [x - inland[0] * reach, z - inland[1] * reach];
  const stand = (across: number): Point => [foot[0] + inland[0] * 0.3 - inland[1] * across, foot[1] + inland[1] * 0.3 + inland[0] * across];
  patches.push(...linePatches('trail', [[x, z], foot], SPUR_HALF_M), ...linePatches('trail', [stand(0.8), stand(-0.8)], 0.7));
};

/** The trail's way inland from its end, where nothing is in the way. */
const layWayInland = ({ patches, shoreOf, beside, clear, lotIndex }: GroundSite, end: Point): void => {
  const s = shoreOf(end[0], end[1]);
  const { inland, down } = beside(s.along, s.side, 0);
  const path = [end, ...[0.2, 0.4, 0.6, 0.8, 1].map((t): Point => [end[0] + inland[0] * 45 * t + down[0] * 16 * Math.sqrt(t), end[1] + inland[1] * 45 * t + down[1] * 16 * Math.sqrt(t)])];
  const free = path.every((b, i) => {
    const a = path[i - 1];
    return !a || (clear(a, b, 0.5) && !lotIndex.hit(b[0], b[1], 2));
  });
  if (free) patches.push(...linePatches('trail', path, TRAIL_HALF_M));
};

export const layFieldTrails = (site: GroundSite): void => {
  for (const side of ['left', 'right'] as const) {
    if (!site.onLand(side)) continue;
    const salt = side === 'left' ? ROLL.trailLeft : ROLL.trailRight;
    for (let run = 0; run * TRAIL_RUN_M < site.input.lengthM; run += 1) {
      for (const line of wornLines(site, side, run, salt)) {
        site.patches.push(...linePatches('trail', line, TRAIL_HALF_M));
        line.slice(1, -1).forEach((p, i) => {
          if (cellHash(run * 97 + i + 1, STRETCH.spur, salt) <= SPUR_SHARE) laySpur(site, p);
        });
        const end = line[line.length - 1];
        if (end) layWayInland(site, end);
      }
    }
  }
};
