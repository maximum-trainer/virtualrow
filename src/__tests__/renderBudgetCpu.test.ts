import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  CPU_BUDGET_BY_TIER,
  overCpuBudget,
} from '../lib/renderer/renderBudget';
import type { PerformanceMode } from '../components/rower3d/constants';

const TIERS: PerformanceMode[] = ['basic', 'low', 'medium', 'high', 'extra-high'];

describe('CPU_BUDGET_BY_TIER (#1149 FR3)', () => {
  it('p95CpuMs is monotone non-decreasing across tiers', () => {
    for (let i = 1; i < TIERS.length; i += 1) {
      expect(CPU_BUDGET_BY_TIER[TIERS[i]!].p95CpuMs).toBeGreaterThanOrEqual(
        CPU_BUDGET_BY_TIER[TIERS[i - 1]!].p95CpuMs,
      );
    }
  });

  it('low-tier CPU budget is the number the acceptance scenario names', () => {
    expect(CPU_BUDGET_BY_TIER.low.p95CpuMs).toBe(12);
    expect(CPU_BUDGET_BY_TIER.low.maxFrameMs).toBe(50);
    expect(CPU_BUDGET_BY_TIER.low.maxLongTaskMs).toBe(100);
  });

  it('overCpuBudget names the fields that breached', () => {
    const over = overCpuBudget('low', { p95CpuMs: 13 });
    expect(over).toEqual(['p95CpuMs']);
    const frame = overCpuBudget('low', { maxFrameMs: 60 });
    expect(frame).toEqual(['maxFrameMs']);
    const longTask = overCpuBudget('low', { maxLongTaskMs: 200 });
    expect(longTask).toEqual(['maxLongTaskMs']);
    const all = overCpuBudget('low', {
      p95CpuMs: 100,
      maxFrameMs: 100,
      maxLongTaskMs: 500,
    });
    expect(all).toEqual(['p95CpuMs', 'maxFrameMs', 'maxLongTaskMs']);
  });

  it('a cost under budget breaches nothing', () => {
    expect(
      overCpuBudget('low', { p95CpuMs: 1, maxFrameMs: 1, maxLongTaskMs: 1 }),
    ).toEqual([]);
  });

  it('property: overCpuBudget is monotone — strictly higher cost never un-breaches (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...TIERS),
        fc.double({ min: 0, max: 200, noNaN: true }),
        fc.double({ min: 0, max: 200, noNaN: true }),
        (tier, lo, hi) => {
          const low = Math.min(lo, hi);
          const high = Math.max(lo, hi);
          const lowBreached = overCpuBudget(tier, { p95CpuMs: low });
          const highBreached = overCpuBudget(tier, { p95CpuMs: high });
          // Anything breached at `low` is still breached at `high`.
          for (const key of lowBreached) {
            expect(highBreached).toContain(key);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
