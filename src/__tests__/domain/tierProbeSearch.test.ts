import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { PROBE_TIERS, nextTierProbe, type ProbeTier, type TierCost } from '../../lib/domain/tierProbeSearch';

const B = 1000 / 60;
const cost = (tier: ProbeTier, p95Ms: number | null, budgetMs = B): TierCost => ({ tier, p95Ms, budgetMs });

/** Run the search against a device whose warm-up costs `costs[tier]`. */
const search = (start: ProbeTier, costs: Record<ProbeTier, number>, budgetMs = B) => {
  const results: TierCost[] = [];
  for (let i = 0; i < 10; i++) {
    const step = nextTierProbe(start, results);
    if (step.kind === 'pick') return { pick: step.tier, tried: results.map((r) => r.tier) };
    results.push(cost(step.tier, costs[step.tier], budgetMs));
  }
  throw new Error('search did not end');
};

describe('the tier probe search (#1187 FR6)', () => {
  it('builds the starting tier first', () => {
    expect(nextTierProbe('medium', [])).toEqual({ kind: 'try', tier: 'medium' });
  });

  it('Scenario: a warm-up frame of 30 ms at medium and 14 ms at low picks low', () => {
    const r = search('medium', { basic: 8, low: 14, medium: 30, high: 45, 'extra-high': 60 });
    expect(r.pick).toBe('low');
    expect(r.tried).toEqual(['medium', 'low']);
  });

  it('climbs while each tier fits, and keeps the highest that did', () => {
    const r = search('medium', { basic: 2, low: 3, medium: 5, high: 8, 'extra-high': 20 });
    expect(r.pick).toBe('high');
    expect(r.tried).toEqual(['medium', 'high', 'extra-high']);
  });

  it('stops at the top of the ladder', () => {
    const r = search('medium', { basic: 2, low: 3, medium: 5, high: 8, 'extra-high': 11 });
    expect(r.pick).toBe('extra-high');
  });

  it('falls to basic when nothing fits', () => {
    const r = search('medium', { basic: 25, low: 30, medium: 40, high: 50, 'extra-high': 60 });
    expect(r.pick).toBe('basic');
    expect(r.tried).toEqual(['medium', 'low', 'basic']);
  });

  it('budgets by the display: medium at 33 ms fits a 29 Hz panel', () => {
    const r = search('medium', { basic: 18, low: 19, medium: 33, high: 40, 'extra-high': 45 }, 34);
    expect(r.pick).toBe('medium');
  });

  it('keeps the starting tier, unmeasured, when the GPU cannot be timed', () => {
    expect(nextTierProbe('medium', [cost('medium', null)])).toEqual({ kind: 'pick', tier: 'medium', measured: false });
  });

  it('law: picks the highest tier that fits on a device whose cost rises with tier, in at most 3 builds', () => {
    const tierCosts = fc
      .array(fc.double({ min: 0.5, max: 20, noNaN: true }), { minLength: 5, maxLength: 5 })
      .map((steps) => {
        let acc = 0;
        return Object.fromEntries(PROBE_TIERS.map((t, i) => [t, (acc += steps[i] ?? 1)])) as Record<ProbeTier, number>;
      });
    fc.assert(
      fc.property(tierCosts, (costs) => {
        const r = search('medium', costs);
        const fitting = PROBE_TIERS.filter((t) => costs[t] <= B);
        const expected = fitting[fitting.length - 1] ?? 'basic';
        expect(r.pick).toBe(expected);
        expect(r.tried.length).toBeLessThanOrEqual(3);
      }),
    );
  });
});
