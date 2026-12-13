import { describe, expect, it } from 'vitest';
import { TierProbe } from '../lib/ui/tierProbe.svelte';
import type { ProbeTier } from '../lib/domain/tierProbeSearch';

const B = 1000 / 60;

const harness = (start: ProbeTier = 'medium') => {
  const picks: { tier: ProbeTier; measured: boolean }[] = [];
  const timers: { fn: () => void; cleared: boolean }[] = [];
  const probe = new TierProbe({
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
