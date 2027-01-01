import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { workBlocks, restSpans, HR_SETTLE_SECONDS, BLOCK_EPSILON_M, type BlockSample } from '../lib/domain/workBlocks';

/** #1761 D5 — full 2,000 m blocks of work, rest excluded, part-block dropped. */

/** A steady row: `mps` metres per second for `seconds`, 1 Hz, optional power/HR. */
function steady(seconds: number, mps: number, extra: Partial<BlockSample> = {}): BlockSample[] {
  return Array.from({ length: seconds + 1 }, (_, t) => ({ t, distance: t * mps, ...extra }));
}

describe('workBlocks', () => {
  it('splits a 5 km row into two 2 km blocks and drops the last 1 km', () => {
    const blocks = workBlocks(steady(1250, 4)); // 5,000 m at 4 m/s
    expect(blocks).toHaveLength(2);
    expect(blocks[0]!.seconds).toBeCloseTo(500, 6);
    expect(blocks[1]!.seconds).toBeCloseTo(500, 6);
  });

  it('gives no block under 2 km and exactly one at 2,000 m', () => {
    expect(workBlocks(steady(499, 4))).toHaveLength(0);
    expect(workBlocks(steady(500, 4))).toHaveLength(1);
  });

  it('interpolates a block edge inside a sample gap', () => {
    const samples = [
      { t: 0, distance: 0 },
      { t: 450, distance: 1800 },
      { t: 550, distance: 2200 },
    ];
    expect(workBlocks(samples)[0]!.seconds).toBeCloseTo(500, 6);
  });

  it('leaves rest time and rest metres out', () => {
    // 1,200 m work in 300 s, 180 s rest paddling 300 m, 1,200 m work in 300 s.
    const samples: BlockSample[] = [
      { t: 0, distance: 0 },
      { t: 300, distance: 1200 },
      { t: 480, distance: 1500 },
      { t: 780, distance: 2700 },
    ];
    const boundaries = [
      { time: 300, distance: 1200, intensity: 'active' as const },
      { time: 480, distance: 1500, intensity: 'rest' as const },
      { time: 780, distance: 2700, intensity: 'active' as const },
    ];
    const blocks = workBlocks(samples, boundaries);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.seconds).toBeCloseTo(500, 6);
  });

  it('averages power over the block and HR only after the settling minute', () => {
    const samples = steady(500, 4, { power: 200 }).map((s) => ({
      ...s,
      heartRate: s.t <= HR_SETTLE_SECONDS ? 100 : 150,
    }));
    const [block] = workBlocks(samples);
    expect(block!.meanPower).toBeCloseTo(200, 6);
    expect(block!.meanHeartRate).toBeCloseTo(150, 6);
    expect(block!.heartRateCoverage).toBeCloseTo(1, 6);
  });

  it('reports no power or HR when the samples have none', () => {
    const [block] = workBlocks(steady(500, 4));
    expect(block!.meanPower).toBeNull();
    expect(block!.meanHeartRate).toBeNull();
    expect(block!.heartRateCoverage).toBe(0);
  });

  it('closes a block the row reaches only to within rounding (fast-check seed 488785125)', () => {
    expect(workBlocks(steady(3000, 5.999999999999666))).toHaveLength(9);
  });

  it('block count is floor(work distance / 2,000) and block times sum to at most the row time', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 3000 }), fc.double({ min: 2, max: 6, noNaN: true }), (seconds, mps) => {
        const samples = steady(seconds, mps);
        const blocks = workBlocks(samples);
        expect(blocks).toHaveLength(Math.floor((seconds * mps + BLOCK_EPSILON_M) / 2000));
        const total = blocks.reduce((s, b) => s + b.seconds, 0);
        expect(total).toBeLessThanOrEqual(seconds + 1e-6);
      }),
    );
  });
});

describe('restSpans', () => {
  it('lists each rest lap as [start, end)', () => {
    expect(
      restSpans([
        { time: 300, distance: 1200, intensity: 'active' },
        { time: 480, distance: 1500, intensity: 'rest' },
      ]),
    ).toEqual([[300, 480]]);
    expect(restSpans()).toEqual([]);
  });
});
