import { describe, expect, it } from 'vitest';
import { TREELINE_MODEL_ID, TREELINE_VARIANT_IDS, treelineBaseId, treelineVariantAt } from '../treelinePlan';
import { BUILT_IN_FOOTPRINT_LOOKUP } from '../sceneryFootprints';
import { TREELINE_CARD_VARIANT_IDS, ownFarSuffix, sceneryAssetDirFor } from '../../renderer/engine/sceneryFolder';
import { BACKDROP_STRIP_IDS } from '../../renderer/plan/sceneryDrawDistance';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

// `treeline-variants` — a far shore takes one of three card strips by
// position, each standing in for the first wherever it is looked up.
describe('treeline-variants', () => {
  it('spreads the strips along a shore, all three about equally', () => {
    const n = new Map<string, number>();
    for (let i = 0; i < 600; i += 1) {
      const id = treelineVariantAt(i * 97.3, 120 + i * 13.7);
      n.set(id, (n.get(id) ?? 0) + 1);
    }
    expect([...n.keys()].sort()).toEqual([TREELINE_MODEL_ID, ...TREELINE_VARIANT_IDS].sort());
    for (const c of n.values()) expect(c).toBeGreaterThan(140);
    expect(treelineVariantAt(10, 20)).toBe(treelineVariantAt(10, 20));
  });

  it('stands each variant in for the first: footprint, folder, far ridge, draw distance', () => {
    for (const id of TREELINE_VARIANT_IDS) {
      expect(treelineBaseId(id)).toBe(TREELINE_MODEL_ID);
      expect(BUILT_IN_FOOTPRINT_LOOKUP(id)).toEqual(BUILT_IN_FOOTPRINT_LOOKUP(TREELINE_MODEL_ID));
      expect(TREELINE_CARD_VARIANT_IDS.has(id)).toBe(true);
      expect(BACKDROP_STRIP_IDS.has(id)).toBe(true);
      const dir = sceneryAssetDirFor(id, false, new Set(), false, false, 'cards');
      expect(dir).toBe('backdrop/treeline-cards');
      expect(ownFarSuffix(id, dir, true)).toBe('.far-ridge');
      for (const rung of ['', '.lod1', '.lod0_hq', '.far', '.far-ridge']) {
        expect(existsSync(join(process.cwd(), 'public/assets', dir, `${id}${rung}.glb`)), `${id}${rung}`).toBe(true);
      }
    }
    expect(treelineBaseId('f46-hill-ridge-far')).toBe('f46-hill-ridge-far');
  });
});
