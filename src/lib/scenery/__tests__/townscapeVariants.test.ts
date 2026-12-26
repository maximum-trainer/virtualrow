import { describe, expect, it } from 'vitest';
import { TOWNSCAPE_ID, TOWNSCAPE_VARIANTS, townscapeVariantId } from '../townscapeVariants';
import { SCENERY_FOOTPRINTS } from '../sceneryFootprints.generated';
import { BACKDROP_STRIP_IDS } from '../../renderer/plan/sceneryDrawDistance';

// `townscape-variants` — the low town across the water in three streets, not one repeated.
describe('townscapeVariantId', () => {
  it('spreads the strips along a shore, a third each, the same piece the same', () => {
    const n = new Map<string, number>();
    for (let i = 0; i < 600; i += 1) {
      const id = townscapeVariantId(TOWNSCAPE_ID, i * 90.4, 300 + i * 7.3);
      n.set(id, (n.get(id) ?? 0) + 1);
    }
    expect([...n.keys()].sort()).toEqual([...TOWNSCAPE_VARIANTS].sort());
    for (const c of n.values()) expect(c).toBeGreaterThan(140);
    expect(townscapeVariantId(TOWNSCAPE_ID, 5, 6)).toBe(townscapeVariantId(TOWNSCAPE_ID, 5, 6));
    expect(townscapeVariantId('f47-skyline-strip', 5, 6)).toBe('f47-skyline-strip');
  });

  it('ships every variant in the kit as a backdrop strip of the first\'s size', () => {
    const first = SCENERY_FOOTPRINTS[TOWNSCAPE_ID]!;
    for (const id of TOWNSCAPE_VARIANTS) {
      const fp = SCENERY_FOOTPRINTS[id];
      expect(fp, id).toBeDefined();
      expect(Math.abs(fp!.extentX - first.extentX)).toBeLessThan(10);
      expect(BACKDROP_STRIP_IDS.has(id)).toBe(true);
    }
  });
});
