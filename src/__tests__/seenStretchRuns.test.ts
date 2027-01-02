// @vitest-environment node
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { STRETCH_M, stretchCount, stretchRuns } from '../../scripts/seenStretchRuns';
import { stretchAt } from '../lib/scenery/seenStretches';

describe('seen stretches, as the bake builds them', () => {
  it('folds the stretches a building is seen from into runs, and back', () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.integer({ min: 0, max: 500 }), { maxLength: 40 }), (stretches) => {
        const runs = stretchRuns(stretches);
        const back = runs.flatMap(([first, count]) => Array.from({ length: count }, (_, i) => first + i));
        expect(back).toEqual([...stretches].sort((a, b) => a - b));
        // Runs never touch: two that did would be one.
        runs.slice(1).forEach(([first], k) => expect(first).toBeGreaterThan(runs[k]![0] + runs[k]![1]));
      }),
    );
  });

  it('counts a short last stretch, and a course of none as one', () => {
    expect(stretchCount({ stretchM: 100, courseM: 1_050 })).toBe(11);
    expect(stretchCount({ stretchM: 100, courseM: 1_000 })).toBe(10);
    expect(stretchCount({ stretchM: STRETCH_M, courseM: 0 })).toBe(1);
  });

  it('law: the finish is in the bake\'s last stretch, where the scene puts the boat', () => {
    fc.assert(
      fc.property(fc.integer({ min: 10, max: 500 }), fc.double({ min: 1, max: 50_000, noNaN: true }), (stretchM, courseM) => {
        expect(stretchAt(1, { stretchM, courseM })).toBe(stretchCount({ stretchM, courseM }) - 1);
      }),
    );
  });
});
