import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { PerformanceMode } from '../../../../components/rower3d/constants';
import { CPU_BUDGET_BY_TIER } from '../../renderBudget';
import {
  applyCpuSample,
  initialAutoDowngradeState,
  oneStepDown,
  SUSTAINED_BREACH_MS,
  TIER_ORDER,
} from '../autoTierDowngrade';

const TIERS: readonly PerformanceMode[] = TIER_ORDER;

describe('autoTierDowngrade (#1149 FR5)', () => {
  it('never raises a tier', () => {
    // A sample well under budget on `low` does not promote to `medium`.
    const state = initialAutoDowngradeState('low');
    const outcome = applyCpuSample(state, { p95CpuMs: 1, nowMs: 0 });
    expect(outcome.tier).toBe('low');
    expect(outcome.demotedFrom).toBeNull();
    expect(outcome.toast).toBeNull();
  });

  it('demotes exactly one tier after 10 s of sustained breach', () => {
    // Start at medium (budget 14 ms). Feed samples at 20 ms every 1 s.
    let state = initialAutoDowngradeState('medium');
    const overBudget = CPU_BUDGET_BY_TIER.medium.p95CpuMs + 10;
    for (let t = 0; t < SUSTAINED_BREACH_MS; t += 1_000) {
      const outcome = applyCpuSample(state, { p95CpuMs: overBudget, nowMs: t });
      expect(outcome.tier).toBe('medium');
      expect(outcome.demotedFrom).toBeNull();
      state = outcome.state;
    }
    // At t = SUSTAINED_BREACH_MS the controller has 10 s of breach — demote.
    const demote = applyCpuSample(state, {
      p95CpuMs: overBudget,
      nowMs: SUSTAINED_BREACH_MS,
    });
    expect(demote.tier).toBe('low');
    expect(demote.demotedFrom).toBe('medium');
    expect(demote.toast).toContain('low');
    expect(demote.state.breachedSinceMs).toBeNull();
  });

  it('a recovery sample clears the breach clock', () => {
    let state = initialAutoDowngradeState('medium');
    state = applyCpuSample(state, { p95CpuMs: 50, nowMs: 0 }).state;
    expect(state.breachedSinceMs).toBe(0);
    state = applyCpuSample(state, { p95CpuMs: 2, nowMs: 5_000 }).state;
    expect(state.breachedSinceMs).toBeNull();
    // Even 1 ms before the next sample runs out the full 10 s before
    // another demotion fires.
    const outcome = applyCpuSample(state, {
      p95CpuMs: 50,
      nowMs: 5_001,
    });
    expect(outcome.demotedFrom).toBeNull();
  });

  it('stays at the floor (basic) without crashing', () => {
    let state = initialAutoDowngradeState('basic');
    for (let t = 0; t <= SUSTAINED_BREACH_MS + 10_000; t += 1_000) {
      const outcome = applyCpuSample(state, { p95CpuMs: 1_000, nowMs: t });
      expect(outcome.tier).toBe('basic');
      expect(outcome.demotedFrom).toBeNull();
      state = outcome.state;
    }
  });

  it('one step down maps each tier to the tier below', () => {
    expect(oneStepDown('extra-high')).toBe('high');
    expect(oneStepDown('high')).toBe('medium');
    expect(oneStepDown('medium')).toBe('low');
    expect(oneStepDown('low')).toBe('basic');
    expect(oneStepDown('basic')).toBe('basic');
  });

  it('property: the controller NEVER raises a tier (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...TIERS),
        fc.array(
          fc.record({
            p95CpuMs: fc.double({ min: 0, max: 200, noNaN: true }),
            dtMs: fc.integer({ min: 1, max: 5_000 }),
          }),
          { maxLength: 200 },
        ),
        (startTier, samples) => {
          let state = initialAutoDowngradeState(startTier);
          let now = 0;
          const startIndex = TIERS.indexOf(startTier);
          for (const s of samples) {
            now += s.dtMs;
            const outcome = applyCpuSample(state, {
              p95CpuMs: s.p95CpuMs,
              nowMs: now,
            });
            const outcomeIndex = TIERS.indexOf(outcome.tier);
            // Never above the tier we started at.
            expect(outcomeIndex).toBeLessThanOrEqual(startIndex);
            state = outcome.state;
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it('property: tier is monotone non-increasing across a run (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...TIERS),
        fc.array(
          fc.record({
            p95CpuMs: fc.double({ min: 0, max: 200, noNaN: true }),
            dtMs: fc.integer({ min: 1, max: 5_000 }),
          }),
          { minLength: 1, maxLength: 200 },
        ),
        (startTier, samples) => {
          let state = initialAutoDowngradeState(startTier);
          let now = 0;
          let lastIndex = TIERS.indexOf(startTier);
          for (const s of samples) {
            now += s.dtMs;
            const outcome = applyCpuSample(state, {
              p95CpuMs: s.p95CpuMs,
              nowMs: now,
            });
            const nextIndex = TIERS.indexOf(outcome.tier);
            expect(nextIndex).toBeLessThanOrEqual(lastIndex);
            lastIndex = nextIndex;
            state = outcome.state;
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it('property: no demotion inside the first 10 s of any single breach', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('low', 'medium', 'high', 'extra-high' as const),
        fc.array(
          fc.record({
            overBy: fc.double({ min: 0.001, max: 100, noNaN: true }),
            dtMs: fc.integer({ min: 1, max: 999 }),
          }),
          { minLength: 1, maxLength: 20 },
        ),
        (startTier, samples) => {
          // All samples sit inside a 1 s span of continuous breach so the
          // elapsed window stays well below SUSTAINED_BREACH_MS.
          let state = initialAutoDowngradeState(startTier as PerformanceMode);
          let now = 0;
          const budget = CPU_BUDGET_BY_TIER[startTier as PerformanceMode].p95CpuMs;
          for (const s of samples) {
            now += s.dtMs;
            if (now >= SUSTAINED_BREACH_MS) return; // precondition failed, skip
            const outcome = applyCpuSample(state, {
              p95CpuMs: budget + s.overBy,
              nowMs: now,
            });
            expect(outcome.demotedFrom).toBeNull();
            state = outcome.state;
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
