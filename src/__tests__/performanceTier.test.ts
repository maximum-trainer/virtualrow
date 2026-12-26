import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  ALL_PERFORMANCE_MODES,
  TIER_LABELS,
  isPerformanceMode,
  tierAtLeast,
  tierBelow,
  tierRank,
} from '../lib/domain/performanceTier';

const tier = fc.constantFrom(...ALL_PERFORMANCE_MODES);

describe('performanceTier', () => {
  it('lists the tiers weakest first, basic at the bottom', () => {
    expect(ALL_PERFORMANCE_MODES[0]).toBe('basic');
    expect(ALL_PERFORMANCE_MODES.map(tierRank)).toEqual(ALL_PERFORMANCE_MODES.map((_, i) => i));
  });

  it('knows its own tiers and nothing else', () => {
    for (const t of ALL_PERFORMANCE_MODES) expect(isPerformanceMode(t)).toBe(true);
    for (const v of ['auto', '', 'High', undefined, null, 3]) expect(isPerformanceMode(v)).toBe(false);
  });

  it('a tier is at least every tier at or below it, and no tier above (law)', () => {
    fc.assert(
      fc.property(tier, tier, (t, floor) => {
        expect(tierAtLeast(t, floor)).toBe(tierRank(t) >= tierRank(floor));
      }),
    );
  });

  it('an unknown or missing tier is at least nothing', () => {
    expect(tierAtLeast(undefined, 'basic')).toBe(false);
    expect(tierAtLeast('auto', 'basic')).toBe(false);
  });

  it('steps down one tier, and not below basic', () => {
    expect(tierBelow('basic')).toBeNull();
    fc.assert(
      fc.property(tier.filter((t) => t !== 'basic'), (t) => {
        const below = tierBelow(t);
        expect(below).not.toBeNull();
        expect(tierRank(below!)).toBe(tierRank(t) - 1);
      }),
    );
  });

  it('names every tier', () => {
    for (const t of ALL_PERFORMANCE_MODES) expect(TIER_LABELS[t]).toMatch(/^[A-Z]/);
  });
});
