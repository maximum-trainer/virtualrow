import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { GRASS_MARGIN_VARIANTS, marginVariantId } from '../marginVariants';
import { TREE_CARD_IDS } from '../treeCardIds';
import { ALONG_BANK_STRIP_IDS } from '../sceneryFootprints';

describe('marginVariantId (margin-variants)', () => {
  it('leaves every other model alone', () => {
    fc.assert(fc.property(fc.double({ noNaN: true, min: -1e4, max: 1e4 }), fc.double({ noNaN: true, min: -1e4, max: 1e4 }), (x, z) => {
      expect(marginVariantId('f03-bank-reed-margin', x, z)).toBe('f03-bank-reed-margin');
      expect(GRASS_MARGIN_VARIANTS).toContain(marginVariantId('f48-grass-margin', x, z));
    }));
  });

  it('lays a run of bank in all three lies, in about equal shares, the same each time', () => {
    const n = new Map<string, number>();
    for (let i = 0; i < 300; i += 1) {
      const id = marginVariantId('f48-grass-margin', i * 3.6, 40 + i * 0.3);
      n.set(id, (n.get(id) ?? 0) + 1);
      expect(marginVariantId('f48-grass-margin', i * 3.6, 40 + i * 0.3)).toBe(id);
    }
    for (const id of GRASS_MARGIN_VARIANTS) expect(n.get(id) ?? 0).toBeGreaterThan(60);
  });

  it('every variant is a leaf-card strip laid along the bank, as the margin is', () => {
    for (const id of GRASS_MARGIN_VARIANTS) {
      expect(TREE_CARD_IDS.has(id), id).toBe(true);
      expect(ALONG_BANK_STRIP_IDS.has(id), id).toBe(true);
    }
  });
});
