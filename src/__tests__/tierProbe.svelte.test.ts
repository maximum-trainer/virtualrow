import { describe, expect, it } from 'vitest';
import { AUTO_TIER_PROBE_POLICY, RENDER_BUDGET_TIER_WEIGHTS, TierProbe, probeScene, type TierProbeOptions } from '../lib/ui/tierProbe.svelte';
import type { ProbeTier } from '../lib/domain/tierProbeSearch';

const B = 1000 / 60;

const harness = (start: ProbeTier = 'medium', extra: Partial<TierProbeOptions> = {}) => {
  const picks: { tier: ProbeTier; measured: boolean }[] = [];
  const timers: { fn: () => void; cleared: boolean }[] = [];
  const probe = new TierProbe({
    ...extra,
    start,
    onPick: (tier, measured) => picks.push({ tier, measured }),
    setTimer: (fn) => {
      const t = { fn, cleared: false };
      timers.push(t);
      return t;
    },
    clearTimer: (h) => {
      (h as { cleared: boolean }).cleared = true;
    },
  });
  const fireTimeout = () => {
    const live = timers.filter((t) => !t.cleared);
    const last = live[live.length - 1];
    if (!last) throw new Error('no live timer');
    last.cleared = true;
    last.fn();
  };
  return { probe, picks, fireTimeout };
};

describe('the ride page tier probe (#1187 FR6)', () => {
  it('builds the starting tier first, behind the loading screen', () => {
    const { probe } = harness();
    expect(probe.active).toBe(false);
    probe.begin();
    expect(probe.active).toBe(true);
    expect(probe.tier).toBe('medium');
  });

  it('Scenario: 30 ms at medium and 14 ms at low keeps low, and the loading screen goes once low is up', () => {
    const { probe, picks } = harness();
    probe.begin();
    probe.report({ p95Ms: 30, budgetMs: B });
    expect(probe.tier).toBe('low');
    expect(probe.active).toBe(true);
    probe.report({ p95Ms: 14, budgetMs: B });
    expect(picks).toEqual([{ tier: 'low', measured: true }]);
    expect(probe.tier).toBe('low');
    expect(probe.active).toBe(false);
  });

  it('rebuilds the kept tier when the last scene built was another, and waits for it', () => {
    const { probe, picks } = harness();
    probe.begin();
    probe.report({ p95Ms: 8, budgetMs: B }); // medium fits
    probe.report({ p95Ms: 12, budgetMs: B }); // high fits
    probe.report({ p95Ms: 22, budgetMs: B }); // extra-high does not
    expect(picks).toEqual([{ tier: 'high', measured: true }]);
    expect(probe.tier).toBe('high');
    expect(probe.active).toBe(true);
    probe.report({ p95Ms: 12, budgetMs: B });
    expect(probe.active).toBe(false);
    expect(picks).toHaveLength(1);
  });

  it('counts a scene that never warms up as over budget', () => {
    const { probe, fireTimeout } = harness();
    probe.begin();
    fireTimeout();
    expect(probe.tier).toBe('low');
  });

  it('lets the loading screen go if the kept tier never reports', () => {
    const { probe, fireTimeout } = harness();
    probe.begin();
    probe.report({ p95Ms: 8, budgetMs: B });
    probe.report({ p95Ms: 30, budgetMs: B }); // high over: keep medium, rebuild it
    expect(probe.active).toBe(true);
    fireTimeout();
    expect(probe.active).toBe(false);
    expect(probe.tier).toBe('medium');
  });

  it('keeps the starting tier, unmeasured, when the GPU cannot be timed', () => {
    const { probe, picks } = harness();
    probe.begin();
    probe.report({ p95Ms: null, budgetMs: B });
    expect(picks).toEqual([{ tier: 'medium', measured: false }]);
    expect(probe.active).toBe(false);
  });

  it('ignores reports before it begins and after it is done', () => {
    const { probe, picks } = harness();
    probe.report({ p95Ms: 5, budgetMs: B });
    expect(probe.tier).toBeNull();
    probe.begin();
    probe.report({ p95Ms: null, budgetMs: B });
    probe.report({ p95Ms: 5, budgetMs: B });
    expect(picks).toHaveLength(1);
  });
});

/**
 * #1629 FR1 — the device check measures a short fixed scene (the bundled
 * Charles demo) rather than whatever route the rower picked, and maps its
 * gpuMs to a tier with RENDER_BUDGET's per-tier GPU cost.
 */
describe('the device check on a fixed scene (#1629)', () => {
  it('says it is searching while candidate tiers are built, and not once a tier is kept', () => {
    const { probe } = harness('medium', { keptSceneDiffers: () => true, weights: RENDER_BUDGET_TIER_WEIGHTS });
    expect(probe.searching).toBe(false);
    probe.begin();
    expect(probe.searching).toBe(true);
    probe.report({ p95Ms: 40, budgetMs: B }); // medium over: try basic
    expect(probe.searching).toBe(true);
    probe.report({ p95Ms: 16, budgetMs: B }); // basic fits, low predicted far over: keep basic
    expect(probe.searching).toBe(false);
  });

  it("keeps the loading screen up for the rower's own route at the kept tier, even when that tier was the last one measured", () => {
    const { probe, picks } = harness('medium', { keptSceneDiffers: () => true, weights: RENDER_BUDGET_TIER_WEIGHTS });
    probe.begin();
    probe.report({ p95Ms: 33, budgetMs: 34 }); // Intel gen-9, 29 Hz: medium fits, high predicted far over
    expect(picks).toEqual([{ tier: 'medium', measured: true }]);
    expect(probe.tier).toBe('medium');
    expect(probe.active).toBe(true);
    probe.report({ p95Ms: 20, budgetMs: 34 }); // the rower's route, warmed up
    expect(probe.active).toBe(false);
  });

  it('with the demo route itself selected, the last scene measured is the one kept', () => {
    const { probe } = harness('medium', { keptSceneDiffers: () => false, weights: RENDER_BUDGET_TIER_WEIGHTS });
    probe.begin();
    probe.report({ p95Ms: 33, budgetMs: 34 });
    expect(probe.active).toBe(false);
  });

  it('weights each tier by its RENDER_BUDGET gpuMs', () => {
    expect(RENDER_BUDGET_TIER_WEIGHTS).toEqual({ basic: 6, low: 9, medium: 12, high: 18, 'extra-high': 24 });
  });

  it('predicts from RENDER_BUDGET gpuMs: an RTX 2070 goes medium → extra-high in two builds', () => {
    const { probe, picks } = harness('medium', { weights: RENDER_BUDGET_TIER_WEIGHTS });
    probe.begin();
    probe.report({ p95Ms: 7.9, budgetMs: B });
    expect(probe.tier).toBe('extra-high');
    probe.report({ p95Ms: 11.2, budgetMs: B });
    expect(picks).toEqual([{ tier: 'extra-high', measured: true }]);
    expect(probe.results.map((r) => r.tier)).toEqual(['medium', 'extra-high']);
  });

  it('AC2: a device that cannot hold basic keeps basic, measured', () => {
    const { probe, picks } = harness('medium', { weights: RENDER_BUDGET_TIER_WEIGHTS });
    probe.begin();
    probe.report({ p95Ms: 60, budgetMs: B });
    expect(picks).toEqual([{ tier: 'basic', measured: true }]);
    expect(probe.tier).toBe('basic');
  });
});

describe('which route the ride page builds during the device check (#1629)', () => {
  const selected = { id: '7' };
  const demo = { id: '1' };

  it('builds the fixed demo scene while searching, once its map data is in', () => {
    expect(probeScene({ searching: true, selected, fixed: demo, fixedReady: true })).toEqual({ route: demo, measure: true });
  });

  it('builds the demo scene but does not measure it before its map data lands', () => {
    expect(probeScene({ searching: true, selected, fixed: demo, fixedReady: false })).toEqual({ route: demo, measure: false });
  });

  it("builds the rower's own route once a tier is kept", () => {
    expect(probeScene({ searching: false, selected, fixed: demo, fixedReady: true })).toEqual({ route: selected, measure: true });
  });

  it("falls back to the rower's own route when there is no demo route", () => {
    expect(probeScene({ searching: true, selected, fixed: null, fixedReady: false })).toEqual({ route: selected, measure: true });
  });
});

describe('the device check reports what it measured (#1629, laptop AC1)', () => {
  it('publishes each measured tier, the budget and the pick', () => {
    const seen: unknown[] = [];
    const { probe } = harness('medium', { weights: RENDER_BUDGET_TIER_WEIGHTS, publish: (s) => seen.push(s) });
    probe.begin();
    probe.report({ p95Ms: 50, budgetMs: 34 }); // basic predicted 25 ms: build it
    expect(seen.at(-1)).toEqual({ results: [{ tier: 'medium', p95Ms: 50, budgetMs: 34 }], picked: null });
    probe.report({ p95Ms: 40, budgetMs: 34 }); // basic over too: keep basic
    expect(seen.at(-1)).toEqual({
      results: [
        { tier: 'medium', p95Ms: 50, budgetMs: 34 },
        { tier: 'basic', p95Ms: 40, budgetMs: 34 },
      ],
      picked: { tier: 'basic', measured: true },
    });
  });
});

describe('the device check reads the warm-up median (#1629 laptop pass 2)', () => {
  it('keeps the median with each result and picks from it', () => {
    const { probe } = harness('medium', { weights: RENDER_BUDGET_TIER_WEIGHTS });
    probe.begin();
    // Intel gen-9 on a 60 Hz panel: medium's slow frames read the screen as 34 ms.
    probe.report({ p95Ms: 63.2, p50Ms: 38.6, budgetMs: 34 });
    expect(probe.results[0]).toEqual({ tier: 'medium', p95Ms: 63.2, p50Ms: 38.6, budgetMs: 34 });
    expect(probe.tier).toBe('low'); // predicted 29 ms against 34
    // Low runs at the screen's real 60 Hz: every scene is now judged against 16.7 ms.
    probe.report({ p95Ms: 26, p50Ms: 21, budgetMs: B });
    expect(probe.tier).toBe('basic'); // predicted 14 ms
  });
});

describe("Auto's 30 fps target (#1629, the maintainer 21 Dec)", () => {
  it('is 33.3 ms', () => {
    expect(AUTO_TIER_PROBE_POLICY.minBudgetMs).toBeCloseTo(1000 / 30, 5);
  });

  it('Intel gen-9 (laptop pass 3, run 1): medium at 30.6 ms fits, high at 41.5 ms does not: keeps medium', () => {
    const { probe, picks } = harness('medium', { weights: RENDER_BUDGET_TIER_WEIGHTS, policy: AUTO_TIER_PROBE_POLICY });
    probe.begin();
    probe.report({ p95Ms: 57.4, p50Ms: 30.6, budgetMs: 34 });
    expect(probe.tier).toBe('high');
    probe.report({ p95Ms: 57.7, p50Ms: 41.5, budgetMs: B });
    expect(picks).toEqual([{ tier: 'medium', measured: true }]);
  });
});

describe('the device check with a starting estimate (#1691)', () => {
  it('FR2: begins at the tier estimated from the GPU, not the default start', () => {
    const { probe } = harness('medium', { weights: RENDER_BUDGET_TIER_WEIGHTS, policy: AUTO_TIER_PROBE_POLICY });
    probe.begin('extra-high');
    expect(probe.tier).toBe('extra-high');
  });

  it('FR2: holds the loading screen while the GPU is still being asked, building nothing', () => {
    const { probe } = harness();
    probe.prime();
    expect(probe.active).toBe(true);
    expect(probe.awaiting).toBe(true);
    expect(probe.tier).toBeNull();
    probe.begin('low');
    expect(probe.awaiting).toBe(false);
    expect(probe.tier).toBe('low');
  });

  it('FR2: a prime that is never begun can be let go, and the page carries on', () => {
    const { probe } = harness();
    probe.prime();
    probe.release();
    expect(probe.active).toBe(false);
    expect(probe.awaiting).toBe(false);
  });

  it('FR3: a frame-interval warm-up is passed to the search and gives a measured pick', () => {
    const { probe, picks } = harness('medium', { weights: RENDER_BUDGET_TIER_WEIGHTS, policy: AUTO_TIER_PROBE_POLICY });
    probe.begin();
    probe.report({ p95Ms: 50, p50Ms: 16.7, budgetMs: B, source: 'frames' }); // medium holds 30 fps
    expect(probe.tier).toBe('high'); // one tier up, no jump
    probe.report({ p95Ms: 80, p50Ms: 50, budgetMs: B, source: 'frames' }); // high misses
    expect(picks).toEqual([{ tier: 'medium', measured: true }]);
  });

  it('FR4: the snapshot says where the check started, from what, and on which GPU', () => {
    const snaps: unknown[] = [];
    const { probe } = harness('medium', { weights: RENDER_BUDGET_TIER_WEIGHTS, publish: (s) => snaps.push(s) });
    probe.begin('high', { estimate: { tier: 'high', source: 'adapter', gpuClass: 'intel/xelpg' }, adapter: 'intel|xe-lpg||' });
    probe.report({ p95Ms: 20, p50Ms: 20, budgetMs: 34 });
    expect(snaps.at(-1)).toMatchObject({
      estimate: { tier: 'high', source: 'adapter', gpuClass: 'intel/xelpg' },
      adapter: 'intel|xe-lpg||',
    });
  });

  it('a page that has gone does not start the check when the GPU answer arrives late', () => {
    const { probe } = harness();
    probe.prime();
    probe.dispose();
    probe.begin('high');
    expect(probe.tier).toBeNull();
  });
});
