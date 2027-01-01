// #1761 (VO2max) / #1762 (FTP) — the step both estimates share: which rows
// get one, and how each reaches intervals.icu. Pure and framework-free.
//
// Both issues' recommended decisions: at least 2,000 m of WORK distance (rest
// excluded, so a 2k test counts), and an activity custom field plus one
// description line per estimate. The threshold is a parameter so a different
// pick on either issue changes one constant.
import { computeWorkAverages, type SessionSliceForWorkAverages } from './workoutWorkAverages';

/** Rows with less work distance than this get no estimate (D5: 2k tests count). */
export const ESTIMATE_MIN_WORK_METRES = 2000;

/** One computed value for an activity, with where and how it is shown. */
export interface ActivityEstimate {
  /** intervals.icu custom activity field code. */
  readonly field: string;
  /** Short name in the description line, e.g. `VO2max`. */
  readonly label: string;
  readonly value: number;
  readonly unit: string;
  /** Decimal places kept in the line and the field. */
  readonly decimals: number;
  /** How the value was worked out, shown so the rower knows what to trust. */
  readonly method: string;
}

/** True when the row's work distance (rest excluded) reaches `minMetres`. */
export function isEligibleForEstimates(
  session: SessionSliceForWorkAverages,
  minMetres: number = ESTIMATE_MIN_WORK_METRES,
): boolean {
  return computeWorkAverages(session).distance >= minMetres;
}

const rounded = (e: ActivityEstimate): number => {
  const scale = 10 ** e.decimals;
  return Math.round(e.value * scale) / scale;
};

const usable = (e: ActivityEstimate): boolean => Number.isFinite(e.value);

/** `VO2max (est., Concept2 formula): 52.3 ml/kg/min`, one per estimate. */
export function estimateDescriptionLines(estimates: readonly ActivityEstimate[]): string[] {
  return estimates
    .filter(usable)
    .map((e) => `${e.label} (est., ${e.method}): ${rounded(e).toFixed(e.decimals)} ${e.unit}`);
}

/** The activity description: the base line, then one line per estimate. */
export function activityDescription(base: string, estimates: readonly ActivityEstimate[]): string {
  return [base, ...estimateDescriptionLines(estimates)].join('\n');
}

/** Every estimate in one map, so a single PUT writes them all (no racing PUTs). */
export function activityFieldMap(estimates: readonly ActivityEstimate[]): Record<string, number> {
  return Object.fromEntries(estimates.filter(usable).map((e) => [e.field, rounded(e)]));
}

/**
 * The intervals.icu custom item that defines an estimate's activity field
 * (`POST /api/v1/athlete/0/custom-item`). A PUT to a field code the athlete
 * has no definition for is dropped, so the definition comes first.
 */
export interface ActivityFieldDefinition {
  readonly type: 'ACTIVITY_FIELD';
  readonly visibility: 'PRIVATE';
  readonly name: string;
  readonly description: string;
  readonly content: {
    readonly code: string;
    readonly name: string;
    readonly type: 'numeric';
    readonly inline: true;
    readonly units: string;
    readonly suffix: string;
    readonly number_format: string;
  };
}

export function activityFieldDefinition(e: ActivityEstimate): ActivityFieldDefinition {
  const name = `${e.label} (est.)`;
  return {
    type: 'ACTIVITY_FIELD',
    visibility: 'PRIVATE',
    name,
    description: `${e.label} estimated by VirtualRow from rows of 2 km or more (${e.unit}).`,
    content: {
      code: e.field,
      name,
      type: 'numeric',
      inline: true,
      units: e.unit,
      suffix: e.unit,
      number_format: `.${e.decimals}f`,
    },
  };
}

/** Field codes already defined in a `GET custom-item` answer. */
export function definedFieldCodes(items: unknown): Set<string> {
  const codes = new Set<string>();
  if (!Array.isArray(items)) return codes;
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const type: unknown = 'type' in item ? item.type : null;
    const content: unknown = 'content' in item ? item.content : null;
    if (type !== 'ACTIVITY_FIELD' || typeof content !== 'object' || content === null) continue;
    const code: unknown = 'code' in content ? content.code : null;
    if (typeof code === 'string') codes.add(code);
  }
  return codes;
}
