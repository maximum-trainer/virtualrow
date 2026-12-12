// #1147 FR2 — pre-row drag factor guidance.
//
// Rowers set the damper before rowing, so the app reads the PM5's drag
// factor at connect and shows it against a recommended range. Concept2
// publishes no official per-category table; these bands follow the ARA /
// GB-team figures Concept2's forum and coaches quote (heavyweight men ~140,
// women ~130, lightweights 5 lower) and Concept2's own "damper 3 to 5"
// advice for everyone else. We know the rower's gender from their profile,
// not their weight, so the category is men / women / general.
//
// Pure, framework-free, strict-ready.

export type DragFactorCategory = 'men' | 'women' | 'general';

export interface DragFactorRange {
  readonly min: number;
  readonly max: number;
}

export const DRAG_FACTOR_RANGES: Readonly<Record<DragFactorCategory, DragFactorRange>> = {
  men: { min: 130, max: 140 },
  women: { min: 120, max: 130 },
  general: { min: 110, max: 135 },
};

const CATEGORY_LABEL: Readonly<Record<DragFactorCategory, string>> = {
  men: 'men',
  women: 'women',
  general: 'most rowers',
};

export const dragFactorCategoryFor = (gender: 'male' | 'female' | undefined | null): DragFactorCategory =>
  gender === 'male' ? 'men' : gender === 'female' ? 'women' : 'general';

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
