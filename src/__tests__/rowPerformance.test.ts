import { describe, expect, it, beforeEach } from 'vitest';
import fc from 'fast-check';
import {
  FRAME_HISTOGRAM_BIN_MS,
  FRAME_HISTOGRAM_MAX_MS,
  beginRowPerformance,
  createFrameHistogram,
  histogramPercentile,
  readRowPerformance,
  recordFrameHistogram,
  recordRowFrame,
  noteRowGovernorStep,
  noteRowTierDropDue,
  readRowGeneration,
  setRowRenderScale,
} from '../lib/renderer/rowPerformance';

describe('frame histogram (#1187 FR7)', () => {
  it('returns null with no samples', () => {
    expect(histogramPercentile(createFrameHistogram(), 0.5)).toBeNull();
  });

  it('agrees with a sorted reference within one bin', () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0, max: FRAME_HISTOGRAM_MAX_MS - 1, noNaN: true }), { minLength: 1, maxLength: 400 }),
        fc.constantFrom(0.5, 0.95),
        (xs, q) => {
          const h = createFrameHistogram();
          for (const x of xs) recordFrameHistogram(h, x);
          const sorted = [...xs].sort((a, b) => a - b);
          const reference = sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] ?? 0;
          const got = histogramPercentile(h, q) ?? Number.NaN;
          expect(Math.abs(got - reference)).toBeLessThanOrEqual(FRAME_HISTOGRAM_BIN_MS);
        },
      ),
    );
  });

  it('is monotone in the quantile', () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0, max: 500, noNaN: true }), { minLength: 1, maxLength: 200 }),
        (xs) => {
          const h = createFrameHistogram();
          for (const x of xs) recordFrameHistogram(h, x);
          expect(histogramPercentile(h, 0.5) ?? 0).toBeLessThanOrEqual(histogramPercentile(h, 0.95) ?? 0);
        },
      ),
    );
  });

  it('clamps samples past the top into the last bin and ignores junk', () => {
    const h = createFrameHistogram();
    recordFrameHistogram(h, 10_000);
    recordFrameHistogram(h, Number.NaN);
    recordFrameHistogram(h, -3);
    expect(h.count).toBe(1);
    expect(histogramPercentile(h, 0.5)).toBe(FRAME_HISTOGRAM_MAX_MS);
  });
});

describe('row performance seam (#1187 FR7)', () => {
  beforeEach(() => beginRowPerformance());

  it('is null before any frame of the row', () => {
    expect(readRowPerformance()).toBeNull();
  });

  it('summarises tier, scale, governor steps and frame times for the row', () => {
    for (let i = 0; i < 100; i++) recordRowFrame({ tier: 'medium', dtMs: i < 50 ? 16 : 33, gpuMs: 12, cpuMs: 3 });
    setRowRenderScale(0.85);
    noteRowGovernorStep();
    const s = readRowPerformance();
    expect(s).not.toBeNull();
    expect(s?.tier).toBe('medium');
    expect(s?.renderScale).toBe(0.85);
    expect(s?.governorSteps).toBe(1);
    expect(s?.frames).toBe(100);
    expect(s?.frameP50Ms).toBeCloseTo(16, 0);
    expect(s?.frameP95Ms).toBeCloseTo(33, 0);
    expect(s?.gpuP95Ms).toBeCloseTo(12, 0);
  });

  it('reports gpuP95Ms null when the adapter has no timestamp-query', () => {
    recordRowFrame({ tier: 'low', dtMs: 16, gpuMs: 0, cpuMs: 2 });
    expect(readRowPerformance()?.gpuP95Ms).toBeNull();
  });

  it('starts each row fresh', () => {
    recordRowFrame({ tier: 'low', dtMs: 40, gpuMs: 30, cpuMs: 2 });
    setRowRenderScale(0.7);
    noteRowGovernorStep();
    beginRowPerformance();
    recordRowFrame({ tier: 'low', dtMs: 16, gpuMs: 10, cpuMs: 2 });
    const s = readRowPerformance();
    expect(s?.frames).toBe(1);
    expect(s?.governorSteps).toBe(0);
    // The render scale carries over: it is the engine's live setting, not a per-row count.
    expect(s?.renderScale).toBe(0.7);
  });

  // #1187 FR5 — the engine sees each new row, so the governor can recover between rows.
  it('counts rows, so the engine can tell a new one began', () => {
    const before = readRowGeneration();
    beginRowPerformance();
    expect(readRowGeneration()).toBe(before + 1);
  });

  it('reports a tier drop the governor asked for, until the next row', () => {
    recordRowFrame({ tier: 'medium', dtMs: 50, gpuMs: 45, cpuMs: 3 });
    expect(readRowPerformance()?.tierDropDue).toBe(false);
    noteRowTierDropDue();
    expect(readRowPerformance()?.tierDropDue).toBe(true);
    beginRowPerformance();
    recordRowFrame({ tier: 'low', dtMs: 16, gpuMs: 10, cpuMs: 3 });
    expect(readRowPerformance()?.tierDropDue).toBe(false);
  });
});

describe('tier-drop notice (#1149 FR5 toast)', () => {
  it('tells listeners once per row when the next row will start a tier lower', async () => {
    const { onRowTierDropDue } = await import('../lib/renderer/rowPerformance');
    const seen: string[] = [];
    const off = onRowTierDropDue((tier) => seen.push(tier));
    beginRowPerformance();
    recordRowFrame({ tier: 'high', dtMs: 16, gpuMs: 4, cpuMs: 3 });
    noteRowTierDropDue();
    noteRowTierDropDue();
    expect(seen).toEqual(['high']);
    beginRowPerformance();
    noteRowTierDropDue();
    expect(seen).toEqual(['high', 'high']);
    off();
    beginRowPerformance();
    noteRowTierDropDue();
    expect(seen).toHaveLength(2);
  });
});
