// #1147 FR2 — pre-row drag factor guidance.
//
// Rowers set the damper before rowing, so the app reads the PM5's drag
// factor at connect and shows it against a recommended range. Concept2
// publishes no official per-category table; these bands follow the ARA /
// GB-team figures Concept2's forum and coaches quote (heavyweight men ~140,
// women ~130, lightweights 5 lower) and Concept2's own "damper 3 to 5"
// advice for everyone else. We know the rower's gender from their profile,
// not their weight, so the rower picks their category (seeded from gender).
//
// Pure, framework-free, strict-ready.

export type DragFactorCategory =
  | 'heavyweight-men'
  | 'lightweight-men'
  | 'heavyweight-women'
  | 'lightweight-women'
  | 'junior'
  | 'general';

export interface DragFactorRange {
  readonly min: number;
  readonly max: number;
}

// ARA / GB-team figures: heavyweight men ~140, women ~130, lightweights
// 5 lower; juniors per the J14/15 band. `general` is Concept2's "damper 3
// to 5" span, used until the rower picks a category and when the profile
// has no gender.
export const DRAG_FACTOR_RANGES: Readonly<Record<DragFactorCategory, DragFactorRange>> = {
  'heavyweight-men': { min: 130, max: 140 },
  'lightweight-men': { min: 125, max: 135 },
  'heavyweight-women': { min: 120, max: 130 },
  'lightweight-women': { min: 115, max: 125 },
  junior: { min: 115, max: 125 },
  general: { min: 110, max: 135 },
};

/** Picker order and labels (#1147 FR2, the maintainer 2026-12-12: the rower picks). */
export const DRAG_FACTOR_CATEGORIES: readonly { readonly id: DragFactorCategory; readonly label: string }[] = [
  { id: 'heavyweight-men', label: 'Heavyweight men' },
  { id: 'lightweight-men', label: 'Lightweight men (under 75 kg)' },
  { id: 'heavyweight-women', label: 'Heavyweight women' },
  { id: 'lightweight-women', label: 'Lightweight women (under 61.5 kg)' },
  { id: 'junior', label: 'Junior' },
  { id: 'general', label: 'Not sure / general' },
];

const CATEGORY_LABEL: Readonly<Record<DragFactorCategory, string>> = {
  'heavyweight-men': 'heavyweight men',
  'lightweight-men': 'lightweight men',
  'heavyweight-women': 'heavyweight women',
  'lightweight-women': 'lightweight women',
  junior: 'juniors',
  general: 'most rowers',
};

export const isDragFactorCategory = (value: unknown): value is DragFactorCategory =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(DRAG_FACTOR_RANGES, value);

/** The seed before the rower picks: heavyweight for their profile gender. */
export const dragFactorCategoryFor = (gender: 'male' | 'female' | undefined | null): DragFactorCategory =>
  gender === 'male' ? 'heavyweight-men' : gender === 'female' ? 'heavyweight-women' : 'general';

export type DragFactorStatus = 'low' | 'in-range' | 'high';

export interface DragFactorAdvice {
  readonly dragFactor: number;
  readonly category: DragFactorCategory;
  readonly range: DragFactorRange;
  readonly status: DragFactorStatus;
  /** Short status line, e.g. "Recommended 130–140 for men: in range". */
  readonly summary: string;
  /** The one-line explanation shown under it. */
  readonly explanation: string;
}

export const DRAG_FACTOR_EXPLANATION =
  'Drag factor is how fast the flywheel slows between strokes: higher feels heavier, like a slower boat. Open the damper to raise it, close it to lower it.';

export const adviseDragFactor = (dragFactor: number, category: DragFactorCategory): DragFactorAdvice => {
  const range = DRAG_FACTOR_RANGES[category];
  const status: DragFactorStatus =
    dragFactor < range.min ? 'low' : dragFactor > range.max ? 'high' : 'in-range';
  const verdict =
    status === 'in-range' ? 'in range' : status === 'low' ? 'below, open the damper a little' : 'above, close the damper a little';
  return {
    dragFactor,
    category,
    range,
    status,
    summary: `Recommended ${range.min}–${range.max} for ${CATEGORY_LABEL[category]}: ${verdict}`,
    explanation: DRAG_FACTOR_EXPLANATION,
  };
};
