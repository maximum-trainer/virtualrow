// #1761 — VO2max estimate (ml/kg/min) for a row, averaged over each full
// 2,000 m block of work (D5, decided 2027-01-01).
//
// D1 (decided 2027-01-01): "both, best available".
// - Heart rate (needs a strap and a max HR): each block's oxygen cost from its
//   mean power (Klusiewicz & Faff 2003, Concept2 ergometer, L/min:
//   men 1.1328 + 0.0113 W, women 0.6652 + 0.0128 W), scaled up to max by the
//   block's share of max HR via Swain et al. 1994
//   (%HRmax = 0.64 × %VO2max + 37). Used only when every block has a usable
//   heart rate between 60 % and 95 % of max.
// - Otherwise the Concept2 calculator (Hagerman data), taking each block's
//   time as the 2,000 m time: VO2max = Y × 1000 / kg with
//   Y = a − b × minutes, coefficients by sex, weight and training level,
//   exactly as concept2.com/training/vo2max-calculator computes it.
//
// Pure, framework-free. An estimate only, and it says so.
import type { WorkBlock } from './workBlocks';

export type Sex = 'M' | 'F';
export type TrainingLevel = 'high' | 'low';
export type Vo2maxMethod = 'heart-rate' | 'concept2';

export interface Vo2maxInputs {
  readonly weightKg: number | null;
  readonly sex: Sex | null;
  readonly trainingLevel: TrainingLevel;
  readonly maxHr: number | null;
}

export interface Vo2maxEstimate {
  readonly vo2max: number;
  readonly method: Vo2maxMethod;
  /** One value per full 2,000 m block; `vo2max` is their mean. */
  readonly blocks: readonly number[];
}

export type Vo2maxUnavailable = 'no-full-block' | 'missing-weight' | 'missing-sex' | 'easy-effort';

/** Physiological bounds the result is clamped to. */
export const VO2MAX_RANGE = { min: 10, max: 95 } as const;

/** Concept2 calculator coefficients: Y (L/min) = a − b × minutes. */
export function concept2Coefficients(sex: Sex, weightKg: number, level: TrainingLevel): { a: number; b: number } {
  if (level === 'low') return sex === 'F' ? { a: 10.26, b: 0.93 } : { a: 10.7, b: 0.9 };
  if (sex === 'F') return { a: weightKg <= 61.36 ? 14.6 : 14.9, b: 1.5 };
  return { a: weightKg <= 75 ? 15.1 : 15.7, b: 1.5 };
}

/** The Concept2 calculator for one 2,000 m time in seconds; unclamped. */
export function concept2Vo2max(seconds2k: number, weightKg: number, sex: Sex, level: TrainingLevel): number {
  const { a, b } = concept2Coefficients(sex, weightKg, level);
  return ((a - b * (seconds2k / 60)) * 1000) / weightKg;
}

/** Rowing oxygen cost in L/min at `watts` (Klusiewicz & Faff 2003). */
export function rowingOxygenCost(watts: number, sex: Sex): number {
  return sex === 'F' ? 0.6652 + 0.0128 * watts : 1.1328 + 0.0113 * watts;
}

/** Share of max HR where the Swain relation is trusted. */
export const HR_SHARE_RANGE = { min: 0.6, max: 0.95 } as const;
/** Least share of a block's settled time that must carry a heart rate. */
export const MIN_HR_COVERAGE = 0.8;

/** %VO2max from %HRmax, Swain et al. 1994 (both as fractions). */
export const vo2ShareFromHrShare = (hrShare: number): number => (hrShare * 100 - 37) / 0.64 / 100;

/** The heart-rate estimate for one block, or null when the block can't give one. */
export function heartRateBlockVo2max(block: WorkBlock, weightKg: number, sex: Sex, maxHr: number): number | null {
  if (block.meanPower === null || block.meanHeartRate === null) return null;
  if (block.heartRateCoverage < MIN_HR_COVERAGE) return null;
  const hrShare = block.meanHeartRate / maxHr;
  if (hrShare < HR_SHARE_RANGE.min || hrShare > HR_SHARE_RANGE.max) return null;
  return (rowingOxygenCost(block.meanPower, sex) * 1000) / weightKg / vo2ShareFromHrShare(hrShare);
}

const clamp = (v: number): number => Math.min(VO2MAX_RANGE.max, Math.max(VO2MAX_RANGE.min, v));
const mean = (xs: readonly number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;

/** The heart-rate values of the blocks that qualify (fix 2027-01-02: a warm-up block no longer sinks the rest). */
function heartRateBlocks(blocks: readonly WorkBlock[], kg: number, sex: Sex, maxHr: number | null): number[] {
  if (maxHr === null) return [];
  return blocks.flatMap((b) => {
    const v = heartRateBlockVo2max(b, kg, sex, maxHr);
    return v === null ? [] : [v];
  });
}

/** True when a strap shows every block under the heart-rate range: an easy row the Concept2 formula would misread. */
function looksEasy(blocks: readonly WorkBlock[], maxHr: number | null): boolean {
  if (maxHr === null) return false;
  return blocks.every(
    (b) => b.meanHeartRate !== null && b.heartRateCoverage >= MIN_HR_COVERAGE && b.meanHeartRate / maxHr < HR_SHARE_RANGE.min,
  );
}

/** D1 + D5: the row's estimate, or why there isn't one. */
export function estimateVo2max(
  blocks: readonly WorkBlock[],
  inputs: Vo2maxInputs,
): Vo2maxEstimate | Vo2maxUnavailable {
  if (blocks.length === 0) return 'no-full-block';
  const { weightKg, sex } = inputs;
  if (weightKg === null || !(weightKg > 0)) return 'missing-weight';
  if (sex === null) return 'missing-sex';
  const byHr = heartRateBlocks(blocks, weightKg, sex, inputs.maxHr);
  if (byHr.length > 0) return summarise(byHr, 'heart-rate');
  if (looksEasy(blocks, inputs.maxHr)) return 'easy-effort';
  return summarise(
    blocks.map((b) => concept2Vo2max(b.seconds, weightKg, sex, inputs.trainingLevel)),
    'concept2',
  );
}

const summarise = (raw: readonly number[], method: Vo2maxMethod): Vo2maxEstimate => {
  const values = raw.map(clamp);
  return { vo2max: mean(values), method, blocks: values };
};

/** The method as the summary and the description line name it. */
export const VO2MAX_METHOD_LABEL: Record<Vo2maxMethod, string> = {
  'heart-rate': 'heart rate vs power',
  concept2: 'Concept2 formula',
};
