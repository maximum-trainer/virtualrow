import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { SceneryModelId } from '../../scene/sceneryAssets';
import { REGIONAL_MODELS } from '../../scene/sceneryAssets';
import { LANDMARK_GAP_M, LANDMARK_IDS, bankMixState, bankTintable, pickBankBuilding } from '../bankBuildingMix';

const GB = REGIONAL_MODELS.gb.builtUp;

describe('pickBankBuilding (bank-mix)', () => {
  it('stands landmarks at least LANDMARK_GAP_M apart along a bank', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1e6 }), fc.integer({ min: 100, max: 600 }), (seed0, step) => {
        const state = bankMixState();
        let lastLandmark = -Infinity;
        for (let k = 0; k < 120; k += 1) {
          const at = k * step;
          const id = pickBankBuilding(GB, seed0 + k * 5, at, state);
          if (id && LANDMARK_IDS.has(id)) {
            expect(at - lastLandmark).toBeGreaterThanOrEqual(LANDMARK_GAP_M);
            lastLandmark = at;
          }
        }
      }),
    );
  });

  it('never follows a model with itself while the list has another', () => {
    const state = bankMixState();
    let prev: SceneryModelId | null = null;
    for (let k = 0; k < 200; k += 1) {
      const id = pickBankBuilding(GB, 100 + k * 5, k * 300, state);
      expect(id).not.toBeNull();
      expect(id).not.toBe(prev);
      prev = id;
    }
  });

  it('still uses every model of the list', () => {
    const state = bankMixState();
    const seen = new Set<SceneryModelId>();
    for (let k = 0; k < 200; k += 1) {
      const id = pickBankBuilding(GB, 100 + k * 5, k * 300, state);
      if (id) seen.add(id);
    }
    expect(seen).toEqual(new Set(GB));
  });

  it('skips the building when only a landmark is listed and one stood near', () => {
    const only: SceneryModelId[] = ['d-gb-02-church-square-tower'];
    const state = bankMixState();
    expect(pickBankBuilding(only, 1, 0, state)).toBe('d-gb-02-church-square-tower');
    expect(pickBankBuilding(only, 2, 500, state)).toBeNull();
    expect(pickBankBuilding(only, 3, LANDMARK_GAP_M, state)).toBe('d-gb-02-church-square-tower');
  });

  it('returns null for an empty list', () => {
    expect(pickBankBuilding([], 1, 0, bankMixState())).toBeNull();
  });
});

describe('bankTintable (bank-mix)', () => {
  it('tints town and farm buildings, not landmarks, mills, locks, tents or the OSM kit', () => {
    expect(bankTintable('d-gb-07-small-shop')).toBe(true);
    expect(bankTintable('d-gb-03-riverside-pub')).toBe(true);
    expect(bankTintable('d-nl-03-polder-farmhouse')).toBe(true);
    expect(bankTintable('d-gb-02-church-square-tower')).toBe(false);
    expect(bankTintable('d-nl-02-polder-windmill')).toBe(false);
    expect(bankTintable('d-nl-04-canal-lock')).toBe(false);
    expect(bankTintable('d-gb-06-regatta-marquee')).toBe(false);
    expect(bankTintable('d-osm-house-small')).toBe(false);
  });
});
