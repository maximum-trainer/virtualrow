/**
 * #1147 FR2 — the pre-row drag factor guide.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  adviseDragFactor,
  dragFactorCategoryFor,
  DRAG_FACTOR_RANGES,
  DRAG_FACTOR_CATEGORIES,
  isDragFactorCategory,
  type DragFactorCategory,
} from '../lib/domain/dragFactorGuide';

describe('drag factor guide (#1147 FR2)', () => {
  it('picks the category from the profile gender', () => {
    expect(dragFactorCategoryFor('male')).toBe('heavyweight-men');
    expect(dragFactorCategoryFor('female')).toBe('heavyweight-women');
    expect(dragFactorCategoryFor(undefined)).toBe('general');
    expect(dragFactorCategoryFor(null)).toBe('general');
  });

  it('offers every category in the picker, lightweights 5 below heavyweights', () => {
    expect(DRAG_FACTOR_CATEGORIES.map((c) => c.id).sort()).toEqual(Object.keys(DRAG_FACTOR_RANGES).sort());
    expect(DRAG_FACTOR_RANGES['lightweight-men'].max).toBe(DRAG_FACTOR_RANGES['heavyweight-men'].max - 5);
    expect(DRAG_FACTOR_RANGES['lightweight-women'].max).toBe(DRAG_FACTOR_RANGES['heavyweight-women'].max - 5);
    expect(isDragFactorCategory('junior')).toBe(true);
    expect(isDragFactorCategory('men')).toBe(false);
    expect(isDragFactorCategory('toString')).toBe(false);
  });

  it('says in range, low or high with the range and a one-line explanation', () => {
    const ok = adviseDragFactor(135, 'heavyweight-men');
    expect(ok.status).toBe('in-range');
    expect(ok.summary).toBe('Recommended 130–140 for heavyweight men: in range');
    expect(ok.explanation).toMatch(/flywheel/);
    expect(ok.explanation.includes('\n')).toBe(false);
    expect(adviseDragFactor(110, 'heavyweight-women').status).toBe('low');
    expect(adviseDragFactor(110, 'heavyweight-women').summary).toMatch(/open the damper/);
    expect(adviseDragFactor(150, 'general').status).toBe('high');
    expect(adviseDragFactor(150, 'general').summary).toMatch(/close the damper/);
  });

  it('law: the status agrees with the range bounds, inclusive', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 255 }),
        fc.constantFrom<DragFactorCategory>(...DRAG_FACTOR_CATEGORIES.map((c) => c.id)),
        (df, cat) => {
          const { min, max } = DRAG_FACTOR_RANGES[cat];
          const { status } = adviseDragFactor(df, cat);
          expect(status === 'in-range').toBe(df >= min && df <= max);
          expect(status === 'low').toBe(df < min);
          expect(status === 'high').toBe(df > max);
        },
      ),
    );
  });
});
