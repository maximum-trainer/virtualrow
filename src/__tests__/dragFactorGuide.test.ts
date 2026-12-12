/**
 * #1147 FR2 — the pre-row drag factor guide.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  adviseDragFactor,
  dragFactorCategoryFor,
  DRAG_FACTOR_RANGES,
  type DragFactorCategory,
} from '../lib/domain/dragFactorGuide';

describe('drag factor guide (#1147 FR2)', () => {
  it('picks the category from the profile gender', () => {
    expect(dragFactorCategoryFor('male')).toBe('men');
    expect(dragFactorCategoryFor('female')).toBe('women');
    expect(dragFactorCategoryFor(undefined)).toBe('general');
    expect(dragFactorCategoryFor(null)).toBe('general');
  });

  it('says in range, low or high with the range and a one-line explanation', () => {
    const ok = adviseDragFactor(135, 'men');
    expect(ok.status).toBe('in-range');
    expect(ok.summary).toBe('Recommended 130–140 for men: in range');
    expect(ok.explanation).toMatch(/flywheel/);
    expect(ok.explanation.includes('\n')).toBe(false);
    expect(adviseDragFactor(110, 'women').status).toBe('low');
    expect(adviseDragFactor(110, 'women').summary).toMatch(/open the damper/);
    expect(adviseDragFactor(150, 'general').status).toBe('high');
    expect(adviseDragFactor(150, 'general').summary).toMatch(/close the damper/);
  });

  it('law: the status agrees with the range bounds, inclusive', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 255 }),
        fc.constantFrom<DragFactorCategory>('men', 'women', 'general'),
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
