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
  it('never offers ultra: auto settles at extra-high at most', () => {
    expect(PROBE_TIERS).not.toContain('ultra');
    expect(PROBE_TIERS.at(-1)).toBe('extra-high');
  });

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

/**
 * #1629 FR1 — the device check maps measured gpuMs to a tier with
 * RENDER_BUDGET's per-tier GPU cost (6 / 9 / 12 / 18 / 24 ms) as the ratio
 * one tier's scene costs against another's: one measured scene predicts the
 * rest, so the search jumps to the tier the prediction says fits and stops
 * when it says nothing higher does.
 */
describe('the tier probe search, predicted from RENDER_BUDGET gpuMs (#1629)', () => {
  const W: Record<ProbeTier, number> = { basic: 6, low: 9, medium: 12, high: 18, 'extra-high': 24 };
  const searchW = (start: ProbeTier, costs: Record<ProbeTier, number>, budgetMs = B) => {
    const results: TierCost[] = [];
    for (let i = 0; i < 10; i++) {
      const step = nextTierProbe(start, results, W);
      if (step.kind === 'pick') return { pick: step.tier, measured: step.measured, tried: results.map((r) => r.tier) };
      results.push(cost(step.tier, costs[step.tier], budgetMs));
    }
    throw new Error('search did not end');
  };

  it("AC1: The maintainer's laptop, Intel gen-9 on its 29 Hz panel (Charles, 1212×511), lands on medium after one build", () => {
    const r = searchW('medium', { basic: 18.1, low: 19.3, medium: 33.2, high: 35.1, 'extra-high': 36.4 }, 34);
    expect(r.pick).toBe('medium');
    expect(r.tried).toEqual(['medium']);
  });

  it("AC1: The maintainer's laptop, RTX 2070 at 60 Hz, jumps from medium straight to extra-high and keeps it", () => {
    const r = searchW('medium', { basic: 3.9, low: 4.5, medium: 7.9, high: 9.4, 'extra-high': 11.2 });
    expect(r.pick).toBe('extra-high');
    expect(r.tried).toEqual(['medium', 'extra-high']);
  });

  it('a jump that misses falls back to the tier between that fits', () => {
    // Medium 7 ms predicts extra-high at 14 ms; it measures 20, high measures 12.
    const r = searchW('medium', { basic: 3, low: 5, medium: 7, high: 12, 'extra-high': 20 });
    expect(r.pick).toBe('high');
    expect(r.tried).toEqual(['medium', 'extra-high', 'high']);
  });

  it('over budget, jumps down to the tier predicted to fit', () => {
    // Medium 40 ms predicts basic at 20 ms, low at 30: only basic is under 16.7.
    const r = searchW('medium', { basic: 15.5, low: 24, medium: 40, high: 60, 'extra-high': 80 });
    expect(r.pick).toBe('basic');
    expect(r.tried).toEqual(['medium', 'basic']);
  });

  it('AC2: a device that cannot hold basic lands on basic, measured, without building basic to prove it', () => {
    // Medium 60 ms predicts basic at 30 ms: far over 16.7 ms even with the margin.
    const r = searchW('medium', { basic: 30, low: 45, medium: 60, high: 90, 'extra-high': 120 });
    expect(r).toEqual({ pick: 'basic', measured: true, tried: ['medium'] });
  });

  it('AC2: a device that only just misses basic builds basic to check, then keeps it', () => {
    const r = searchW('medium', { basic: 18, low: 27, medium: 38, high: 55, 'extra-high': 70 });
    expect(r).toEqual({ pick: 'basic', measured: true, tried: ['medium', 'basic'] });
  });

  it('AC2: a device that cannot hold basic, probed from basic, stops after one build', () => {
    const r = searchW('basic', { basic: 30, low: 45, medium: 60, high: 90, 'extra-high': 120 });
    expect(r).toEqual({ pick: 'basic', measured: true, tried: ['basic'] });
  });

  it('keeps the starting tier, unmeasured, when the GPU cannot be timed', () => {
    expect(nextTierProbe('medium', [cost('medium', null)], W)).toEqual({ kind: 'pick', tier: 'medium', measured: false });
  });

  it('law: on a device whose costs follow RENDER_BUDGET within ±15%, picks the highest tier that fits (or one short), in at most 4 builds', () => {
    const device = fc.record({
      scale: fc.double({ min: 0.1, max: 8, noNaN: true }),
      noise: fc.array(fc.double({ min: 0.85, max: 1.15, noNaN: true }), { minLength: 5, maxLength: 5 }),
      budgetMs: fc.constantFrom(1000 / 144, 1000 / 60, 34),
      start: fc.constantFrom<ProbeTier>(...PROBE_TIERS),
    });
    fc.assert(
      fc.property(device, ({ scale, noise, budgetMs, start }) => {
        // Rising with tier, as a scene's cost does.
        let floor = 0;
        const costs = Object.fromEntries(
          PROBE_TIERS.map((t, i) => {
            floor = Math.max(floor, W[t] * scale * (noise[i] ?? 1));
            return [t, floor];
          }),
        ) as Record<ProbeTier, number>;
        const r = searchW(start, costs, budgetMs);
        const fitting = PROBE_TIERS.filter((t) => costs[t] <= budgetMs);
        const expected = fitting[fitting.length - 1] ?? 'basic';
        // The prediction may stop one short of a tier that just fits: never above it.
        const got = PROBE_TIERS.indexOf(r.pick);
        const want = PROBE_TIERS.indexOf(expected);
        expect(got).toBeLessThanOrEqual(want);
        expect(want - got).toBeLessThanOrEqual(1);
        // Whatever it keeps fitted (or is basic).
        if (r.pick !== 'basic') expect(costs[r.pick]).toBeLessThanOrEqual(budgetMs);
        // A near miss either side of a prediction costs a build; the walk could take 5.
        expect(r.tried.length).toBeLessThanOrEqual(4);
      }),
    );
  });
});

/**
 * #1629 — laptop pass 2 (21 Dec, Intel gen-9, 60 Hz panel). Medium's slow
 * frames hid the display rate (its scene was judged against 34 ms, basic's
 * against 16.7 ms), and a few ~70 ms upload frames set medium's p95.
 */
describe('the tier probe search reads the warm-up honestly (#1629 laptop pass 2)', () => {
  const W: Record<ProbeTier, number> = { basic: 6, low: 9, medium: 12, high: 18, 'extra-high': 24 };

  it('judges every scene against the fastest display reading, not the one each scene happened to see', () => {
    const results: TierCost[] = [
      { tier: 'medium', p95Ms: 63.2, p50Ms: 38.6, budgetMs: 34 },
      { tier: 'basic', p95Ms: 15.7, p50Ms: 13.6, budgetMs: 1000 / 60 },
    ];
    // Basic fits; low predicted 20.4 ms against 16.7 is a near miss: build it.
    expect(nextTierProbe('medium', results, W)).toEqual({ kind: 'try', tier: 'low' });
  });

  it('reads the warm-up median, so upload spikes do not fail a tier that fits', () => {
    const results: TierCost[] = [{ tier: 'medium', p95Ms: 63, p50Ms: 9, budgetMs: 1000 / 60 }];
    // Median 9 ms: medium fits, extra-high predicted 18 ms is a near miss.
    expect(nextTierProbe('medium', results, W)).toEqual({ kind: 'try', tier: 'high' });
  });

  it('falls back to the p95 when a scene has no median', () => {
    const results: TierCost[] = [{ tier: 'medium', p95Ms: 30, budgetMs: 1000 / 60 }];
    expect(nextTierProbe('medium', results, W)).toEqual({ kind: 'try', tier: 'basic' });
  });
});

/**
 * #1629 (maintainer, 21 Dec: "30 fps, governor may soften") — with the Auto policy
 * every scene is held to at least 33.3 ms, measured at full scale. Laptop
 * pass 3 showed why there is no credit for drawing smaller: on Intel gen-9
 * high cost 22–26 ms at 0.7 scale (the pixel-count guess said 16–20), and a
 * pick of extra-high from that guess flagged a tier drop 12 s into the row.
 */
describe('the tier probe search with the 30 fps policy (#1629)', () => {
  const W: Record<ProbeTier, number> = { basic: 6, low: 9, medium: 12, high: 18, 'extra-high': 24 };
  const POLICY = { minBudgetMs: 1000 / 30 };

  it('laptop pass 3, Intel gen-9 at 60 Hz: medium at a 30.6 ms median fits; high (a near miss) is built and kept out at 41.5 ms', () => {
    const results: TierCost[] = [{ tier: 'medium', p95Ms: 57.4, p50Ms: 30.6, budgetMs: 34 }];
    expect(nextTierProbe('medium', results, W, POLICY)).toEqual({ kind: 'try', tier: 'high' });
    const withHigh = [...results, { tier: 'high' as const, p95Ms: 57.7, p50Ms: 41.5, budgetMs: 1000 / 60 }];
    expect(nextTierProbe('medium', withHigh, W, POLICY)).toEqual({ kind: 'pick', tier: 'medium', measured: true });
  });

  it('laptop pass 3, run 3: high at a 32.0 ms median fits, extra-high at 45.9 ms does not: high is kept', () => {
    const results: TierCost[] = [
      { tier: 'medium', p95Ms: 58.7, p50Ms: 29.0, budgetMs: 34 },
      { tier: 'high', p95Ms: 36.1, p50Ms: 32.0, budgetMs: 1000 / 60 },
    ];
    expect(nextTierProbe('medium', results, W, POLICY)).toEqual({ kind: 'try', tier: 'extra-high' });
    const withXh = [...results, { tier: 'extra-high' as const, p95Ms: 59.9, p50Ms: 45.9, budgetMs: 1000 / 60 }];
    expect(nextTierProbe('medium', withXh, W, POLICY)).toEqual({ kind: 'pick', tier: 'high', measured: true });
  });

  it('laptop pass 3: extra-high at a 44–46 ms median never fits', () => {
    const results: TierCost[] = [
      { tier: 'medium', p95Ms: 51.8, p50Ms: 33.0, budgetMs: 34 },
      { tier: 'extra-high', p95Ms: 68.3, p50Ms: 44.1, budgetMs: 1000 / 60 },
    ];
    // Extra-high's own reading predicts high at 33.1 ms: build it.
    expect(nextTierProbe('medium', results, W, POLICY)).toEqual({ kind: 'try', tier: 'high' });
    const withHigh = [...results, { tier: 'high' as const, p95Ms: 44.9, p50Ms: 33.8, budgetMs: 1000 / 60 }];
    expect(nextTierProbe('medium', withHigh, W, POLICY)).toEqual({ kind: 'pick', tier: 'medium', measured: true });
  });

  it('laptop pass 3, RTX 2070: extra-high at 2.5 ms', () => {
    const results: TierCost[] = [
      { tier: 'medium', p95Ms: 3.3, p50Ms: 2.1, budgetMs: 1000 / 60 },
      { tier: 'extra-high', p95Ms: 3.7, p50Ms: 2.5, budgetMs: 1000 / 60 },
    ];
    expect(nextTierProbe('medium', results, W, POLICY)).toEqual({ kind: 'pick', tier: 'extra-high', measured: true });
  });

  it('never holds a tier to less than 33.3 ms, whatever the display', () => {
    const results: TierCost[] = [{ tier: 'medium', p95Ms: 20, p50Ms: 20, budgetMs: 1000 / 144 }];
    // 20 ms fits 33.3; high predicted 30 ms fits too, extra-high 40 does not: try high.
    expect(nextTierProbe('medium', results, W, POLICY)).toEqual({ kind: 'try', tier: 'high' });
  });

  it('AC2: a device that cannot hold basic at 30 fps keeps basic', () => {
    const results: TierCost[] = [{ tier: 'medium', p95Ms: 200, p50Ms: 180, budgetMs: 1000 / 60 }];
    expect(nextTierProbe('medium', results, W, POLICY)).toEqual({ kind: 'pick', tier: 'basic', measured: true });
  });
});

/**
 * #1691 FR3 — a device with no GPU timer reports frame intervals. They are
 * whole vsyncs, so they cannot predict another tier's cost from RENDER_BUDGET's
 * ratios: the search walks one tier at a time and asks only "did it hold 30 fps".
 */
describe('the tier probe search on frame intervals (#1691 FR3)', () => {
  const W: Record<ProbeTier, number> = { basic: 6, low: 9, medium: 12, high: 18, 'extra-high': 24 };
  const POLICY = { minBudgetMs: 1000 / 30 };
  const frames = (tier: ProbeTier, p50Ms: number, budgetMs = 1000 / 60): TierCost => ({
    tier,
    p95Ms: p50Ms * 1.5,
    p50Ms,
    budgetMs,
    source: 'frames',
  });
  /** A 60 Hz phone whose frame interval at each tier is `intervals[tier]`. */
  const walk = (start: ProbeTier, intervals: Record<ProbeTier, number>) => {
    const results: TierCost[] = [];
    for (let i = 0; i < 10; i++) {
      const step = nextTierProbe(start, results, W, POLICY);
      if (step.kind === 'pick') return { step, tried: results.map((r) => r.tier) };
      results.push(frames(step.tier, intervals[step.tier]));
    }
    throw new Error('search did not end');
  };

  it('is a measurement, not the unmeasured start', () => {
    const r = walk('medium', { basic: 16.7, low: 16.7, medium: 16.7, high: 33.3, 'extra-high': 50 });
    expect(r.step).toEqual({ kind: 'pick', tier: 'high', measured: true, method: 'frames' });
  });

  it('walks up one tier at a time while 30 fps holds (no jumps from ratios)', () => {
    const r = walk('low', { basic: 16.7, low: 16.7, medium: 16.7, high: 16.7, 'extra-high': 50 });
    expect(r.tried).toEqual(['low', 'medium', 'high', 'extra-high']);
    expect(r.step.tier).toBe('high');
  });

  it('walks down until a tier holds 30 fps', () => {
    const r = walk('high', { basic: 33.3, low: 50, medium: 50, high: 66.7, 'extra-high': 83 });
    expect(r.tried).toEqual(['high', 'medium', 'low', 'basic']);
    expect(r.step.tier).toBe('basic');
  });

  it('a frame interval a hair over 33.3 ms (vsync jitter) still holds 30 fps', () => {
    const r = walk('medium', { basic: 16.7, low: 16.7, medium: 34.1, high: 50, 'extra-high': 50 });
    expect(r.step.tier).toBe('medium');
  });

  it('keeps basic when even basic misses 30 fps', () => {
    const r = walk('basic', { basic: 50, low: 66, medium: 80, high: 100, 'extra-high': 120 });
    expect(r).toEqual({ step: { kind: 'pick', tier: 'basic', measured: true, method: 'frames' }, tried: ['basic'] });
  });
});
