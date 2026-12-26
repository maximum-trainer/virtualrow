import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { centrelineIndex, clearOfEveryLeg } from '../everyLegClearance';
import { BUILT_IN_FOOTPRINT_LOOKUP, footprintHalfDepthFor, footprintRadiusFor } from '../sceneryFootprints';

// A straight centreline along X, every 5 m.
const line = centrelineIndex(Array.from({ length: 41 }, (_, i) => [i * 5 - 100, 0, 0] as const));
const corridor = 10;

describe('clearOfEveryLeg (bank-grass)', () => {
  it('lets a strip laid along the bank stand by its half-depth, where a model of the same radius may not', () => {
    const strip = 'f48-grass-margin';
    const depth = footprintHalfDepthFor(strip, BUILT_IN_FOOTPRINT_LOOKUP);
    const radius = footprintRadiusFor(strip, BUILT_IN_FOOTPRINT_LOOKUP);
    expect(depth).toBeLessThan(radius);
    fc.assert(
      fc.property(fc.double({ min: depth + 0.01, max: radius - 0.01, noNaN: true }), fc.double({ min: -50, max: 50, noNaN: true }), (gap, x) => {
        const at = [x, 0, corridor + gap] as const;
        expect(clearOfEveryLeg([{ id: strip, position: at }], line, corridor)).toHaveLength(1);
        // The reed margin keeps its radius rule.
        const reedGap = footprintRadiusFor('f03-bank-reed-margin', BUILT_IN_FOOTPRINT_LOOKUP);
        expect(clearOfEveryLeg([{ id: 'f03-bank-reed-margin', position: [x, 0, corridor + reedGap - 0.01] }], line, corridor)).toHaveLength(0);
      }),
    );
  });

  it('drops a strip whose edge reaches into the corridor', () => {
    const depth = footprintHalfDepthFor('f48-grass-margin', BUILT_IN_FOOTPRINT_LOOKUP);
    expect(clearOfEveryLeg([{ id: 'f48-grass-margin', position: [0, 0, corridor + depth - 0.05] }], line, corridor)).toHaveLength(0);
  });
});
