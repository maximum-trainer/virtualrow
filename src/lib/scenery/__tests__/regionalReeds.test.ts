// `regional-reeds` — the waterline fringe by climate.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REED_FRINGE_VARIANTS, regionalReedAt, regionalReedId } from '../regionalReeds';
import { TREE_CLIMATES } from '../treeClimate';
import { REED_MARGIN_ID } from '../waterlineMargin';
import { EVERGREEN_KIT_IDS } from '../vegetationPalette';
import { DETAIL_DRAW_METRES, sceneryDrawDistanceFor } from '../../renderer/plan/sceneryDrawDistance';

describe('regionalReedId', () => {
  it('lines Mediterranean water with cane, North American with cattail, tropical with papyrus, Australian with tussock', () => {
    expect(regionalReedId(REED_MARGIN_ID, 'mediterranean')).toBe('f03-bank-reed-margin-cane');
    expect(regionalReedId(REED_MARGIN_ID, 'arid')).toBe('f03-bank-reed-margin-cane');
    expect(regionalReedId(REED_MARGIN_ID, 'na-east')).toBe('f03-bank-reed-margin-cattail');
    expect(regionalReedId(REED_MARGIN_ID, 'tropical')).toBe('f03-bank-reed-margin-papyrus');
    expect(regionalReedId(REED_MARGIN_ID, 'australia')).toBe('f03-bank-reed-margin-tussock');
    expect(regionalReedId(REED_MARGIN_ID, 'oceanic')).toBe(REED_MARGIN_ID);
    expect(regionalReedId('f48-grass-margin', 'mediterranean')).toBe('f48-grass-margin');
  });

  it('names only shipped kit models, drawn and wintered as the fringe is', () => {
    const manifest = JSON.parse(readFileSync(join(process.cwd(), 'public/assets/scenery/manifest.json'), 'utf8')) as { models: Record<string, unknown> };
    fc.assert(
      fc.property(fc.constantFrom(...TREE_CLIMATES), (climate) => {
        const id = regionalReedId(REED_MARGIN_ID, climate);
        expect(manifest.models[id]).toBeDefined();
        expect(sceneryDrawDistanceFor(id)).toBe(DETAIL_DRAW_METRES);
        expect(EVERGREEN_KIT_IDS).toContain(id);
      }),
    );
    expect(REED_FRINGE_VARIANTS.size).toBe(4);
  });
});

// A fringe of one species, piece after piece, stood as a wall along the
// bank (Rome: 1205 pieces of giant cane). Each piece now takes one of its
// climate's mix, the climate's own fringe the most.
describe('regionalReedAt (regional-reeds mix)', () => {
  const tally = (climate: (typeof TREE_CLIMATES)[number]) => {
    const n = new Map<string, number>();
    for (let i = 0; i < 600; i += 1) {
      const id = regionalReedAt(REED_MARGIN_ID, climate, i * 7.6, 30 + (i % 7));
      n.set(id, (n.get(id) ?? 0) + 1);
    }
    return n;
  };

  it('mixes the climate\'s fringe with others, its own the most', () => {
    for (const climate of TREE_CLIMATES) {
      const n = tally(climate);
      const main = regionalReedId(REED_MARGIN_ID, climate);
      const top = [...n.entries()].sort((a, b) => b[1] - a[1])[0]![0];
      expect(top, climate).toBe(main);
      for (const id of n.keys()) expect(id === REED_MARGIN_ID || REED_FRINGE_VARIANTS.has(id), id).toBe(true);
    }
    expect(tally('mediterranean').size).toBeGreaterThanOrEqual(3);
    expect(tally('mediterranean').get('f03-bank-reed-margin-cane')!).toBeLessThan(0.6 * 600);
    // Where Phragmites is the native fringe, it stays alone.
    expect([...tally('oceanic').keys()]).toEqual([REED_MARGIN_ID]);
  });

  it('is the same for the same piece, and leaves other models alone', () => {
    expect(regionalReedAt(REED_MARGIN_ID, 'tropical', 12.3, 45.6)).toBe(regionalReedAt(REED_MARGIN_ID, 'tropical', 12.3, 45.6));
    expect(regionalReedAt('f48-grass-margin', 'tropical', 1, 2)).toBe('f48-grass-margin');
  });
});
