// #1761 — a finished row's VO2max, from its samples and the rower's body
// inputs: eligibility (D5, at least 2,000 m of work), full 2 km blocks, the
// D1 method, and the ActivityEstimate that reaches intervals.icu (D2).
// Pure, framework-free.
import type { ActivitySample, IntervalBoundary } from '../types/index';
import { effectiveMaxHr, type HeartRateProfile } from './heartRateZones';
import { isEligibleForEstimates, type ActivityEstimate } from './activityEstimates';
import { workBlocks } from './workBlocks';
import {
  estimateVo2max,
  VO2MAX_METHOD_LABEL,
  type Vo2maxEstimate,
  type Vo2maxInputs,
  type Vo2maxUnavailable,
} from './vo2max';

export interface RowForVo2max {
  readonly distance: number;
  readonly duration: number;
  readonly samples: readonly ActivitySample[];
  readonly intervalBoundaries?: readonly IntervalBoundary[];
}

export type RowVo2max =
  | { readonly kind: 'ineligible' }
  | { readonly kind: 'unavailable'; readonly reason: Vo2maxUnavailable }
  | { readonly kind: 'estimate'; readonly estimate: Vo2maxEstimate };

/** intervals.icu custom activity field code (D2). */
export const VO2MAX_FIELD = 'VirtualRowVO2max';

/** D3 — intervals.icu's latest weight first, the profile's next. */
export function vo2maxInputs(profile: HeartRateProfile, wellnessWeightKg: number | null): Vo2maxInputs {
  return {
    weightKg: wellnessWeightKg ?? profile.weightKg ?? null,
    sex: profile.sex ?? null,
    trainingLevel: profile.trainingLevel ?? 'low',
    maxHr: effectiveMaxHr(profile),
  };
}

export function rowVo2max(row: RowForVo2max, inputs: Vo2maxInputs): RowVo2max {
  if (!isEligibleForEstimates(row)) return { kind: 'ineligible' };
  const result = estimateVo2max(workBlocks(row.samples, row.intervalBoundaries), inputs);
  return typeof result === 'string' ? { kind: 'unavailable', reason: result } : { kind: 'estimate', estimate: result };
}

/** The estimate as intervals.icu gets it: one field, one description line. */
export function vo2maxActivityEstimate(estimate: Vo2maxEstimate): ActivityEstimate {
  return {
    field: VO2MAX_FIELD,
    label: 'VO2max',
    value: estimate.vo2max,
    unit: 'ml/kg/min',
    decimals: 1,
    method: VO2MAX_METHOD_LABEL[estimate.method],
  };
}
