import { describe, expect, it } from 'vitest';
import { SCENERY_FOOTPRINTS } from '../lib/scenery/sceneryFootprints.generated';

// The slipway is a single ramp running down to the water, so the generated
// footprint in `sceneryFootprints.generated` is centred on its origin: placement clears
// 2 m either side of it and 4 m toward and away from the bank.
describe('the slipway footprint', () => {
  const slip = SCENERY_FOOTPRINTS['a10-slipway-ramp'];

  it('is a 4 m by 8 m ramp centred on its origin', () => {
    expect(slip).toBeDefined();
    expect(slip?.extentX).toBeCloseTo(4, 1);
    expect(slip?.extentZ).toBeCloseTo(8, 1);
    expect(slip?.centreX).toBeCloseTo(0, 2);
    expect(slip?.centreZ).toBeCloseTo(0, 2);
  });
});
