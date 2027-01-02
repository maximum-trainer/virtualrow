import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { STEPPED_BASE, STEPPED_BLOCK_BASE, STEPPED_BLOCK_ID, STEPPED_BLOCK_SHARE, STEPPED_ID, STEPPED_SHARE, steppedGableId } from '../steppedGables';

describe('steppedGables (stepped-gables)', () => {
  it('steps about its share of the gable-fronted town houses', () => {
    const ids = Array.from({ length: 4000 }, (_, i) => steppedGableId(STEPPED_BASE, i));
    const share = ids.filter((id) => id === STEPPED_ID).length / ids.length;
    expect(share).toBeGreaterThan(STEPPED_SHARE - 0.03);
    expect(share).toBeLessThan(STEPPED_SHARE + 0.03);
  });

  it('steps about its share of the gabled blocks', () => {
    const ids = Array.from({ length: 4000 }, (_, i) => steppedGableId(STEPPED_BLOCK_BASE, i));
    const share = ids.filter((id) => id === STEPPED_BLOCK_ID).length / ids.length;
    expect(share).toBeGreaterThan(STEPPED_BLOCK_SHARE - 0.03);
    expect(share).toBeLessThan(STEPPED_BLOCK_SHARE + 0.03);
  });

  it('leaves every other model alone', () => {
    fc.assert(
      fc.property(fc.integer(), (id) => {
        expect(steppedGableId('d-osm-residential-narrow-eaves', id)).toBe('d-osm-residential-narrow-eaves');
        expect(steppedGableId('d-osm-residential-medium-mansard', id)).toBe('d-osm-residential-medium-mansard');
      }),
    );
  });
});
