/**
 * `bank-footing` (docs/graphics-roadmap.md) — the height of the drawn bank
 * under a point, so what stands on it stands on it.
 *
 * The bank strip (`renderer/plan/bankStrip.ts`) runs 60 m in from the
 * water and climbs from the waterline to the route's relief height over
 * its first 10 m (`bankReliefAt`). Buildings were placed at 0: on a course
 * whose banks rise two metres, every riverside house stood two metres deep
 * in the grass, its doors and ground-floor windows under it. Pure.
 */

import type { ScenePoint } from '../adapters/landscapeService';
import { BANK_LIFT_METRES } from '../renderer/plan/bankStrip';
import { bankReliefAt } from '../renderer/plan/bankRelief';
import { nearestAlongCourse } from './horizonRelief';

/** The bank strip's width in from the water, metres (`bankStrip`'s default). */
export const BANK_STRIP_METRES = 60;

export interface BankFootingInput {
  course: readonly ScenePoint[];
  /** The course's length, metres: `along / lengthM` is the relief's progress. */
  lengthM: number;
  /** The water's half-width at `along` metres on `side`, metres. */
  halfWidthAt: (along: number, side: 'left' | 'right') => number;
  /** The route's relief at a progress in [0, 1], metres (`reliefForProgress`). */
  reliefAt: (progress: number) => number;
}

/**
 * The drawn bank's height under (x, z), for something reaching `reach`
 * metres towards the water from there: taken at its water-side edge, so its
 * front stands on the ground and its back, a little into the rise, sits in
 * it rather than over air. 0 on the water and past the bank strip, where
 * nothing was lifted before.
 */
export const bankFootingAt = (input: BankFootingInput) => (x: number, z: number, reach = 0): number => {
  if (input.course.length < 2) return 0;
  const { along, side, distance } = nearestAlongCourse(input.course, x, z);
  const fromWater = distance - input.halfWidthAt(along, side);
  if (fromWater < 0 || fromWater > BANK_STRIP_METRES) return 0;
  const progress = input.lengthM > 0 ? Math.min(1, Math.max(0, along / input.lengthM)) : 0;
  return BANK_LIFT_METRES + bankReliefAt(input.reliefAt(progress), Math.max(0, fromWater - reach));
};
