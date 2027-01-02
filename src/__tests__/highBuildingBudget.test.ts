import { describe, expect, it } from 'vitest';
import { HIGH_ROW_FLAGS, MEDIUM_BUILDING_FLAGS, graphicsFeaturesForTier } from '../lib/scene/graphicsFeatures';

// Measured 1 Jan 2027 on Prague and Boston, four shots at high: the full
// building set cost +13-19 % GPU over dev; the medium set with the row
// variety matched dev (2.83 / 2.95 ms against 2.84 / 2.93 ms). The rest
// starts at extra-high.
describe('high keeps to the GPU time it had before the building work', () => {
  it('turns on the medium set and the row variety at high', () => {
    const high = graphicsFeaturesForTier('high');
    for (const id of [...MEDIUM_BUILDING_FLAGS, ...HIGH_ROW_FLAGS]) expect(high[id], id).toBe(true);
  });

  it('holds the row tiling, the perimeter blocks, the roof clutter and the facade shaders back to extra-high', () => {
    const high = graphicsFeaturesForTier('high');
    const extra = graphicsFeaturesForTier('extra-high');
    for (const id of ['terrace-tiling', 'tiling-reach', 'repeat-far', 'small-perimeter', 'large-perimeter', 'roof-clutter', 'town-aprons', 'window-detail', 'eave-cornices', 'storey-bands', 'ground-shops'] as const) {
      expect(high[id], id).toBe(false);
      expect(extra[id], id).toBe(true);
    }
  });
});
