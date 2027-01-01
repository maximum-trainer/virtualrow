// #1762 FR2 property tests for the FTP estimator.
//
// Laws:
//   1. A uniformly stronger row never gives a lower FTP.
//   2. The FTP never exceeds the row's best 5-minute power.
//   3. An estimate is always a finite, positive number of watts.
//
// Seed fixed so a counter-example in CI logs is reproducible locally.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { bestMeanPower, estimateFtp, powerRuns, type FtpSample } from '../../lib/domain/ftpEstimate';

const SEED = 0x17620001;
const NUM_RUNS = 60;

/** A row of 3–25 minutes of blocks of steady power, 60–450 W. */
const row = fc
  .array(fc.record({ seconds: fc.integer({ min: 30, max: 300 }), watts: fc.integer({ min: 60, max: 450 }) }), {
    minLength: 1,
    maxLength: 8,
  })
  .filter((blocks) => {
    const total = blocks.reduce((sum, b) => sum + b.seconds, 0);
    return total >= 180 && total <= 1500;
  });

const expand = (blocks: readonly { seconds: number; watts: number }[], scale = 1): FtpSample[] => {
  const samples: FtpSample[] = [];
  for (const block of blocks) {
    for (let i = 0; i < block.seconds; i += 1) samples.push({ t: samples.length, power: block.watts * scale });
  }
  return samples;
};

const ftpOf = (samples: FtpSample[]): number | undefined => {
  const result = estimateFtp({ samples });
  return 'ftpWatts' in result ? result.ftpWatts : undefined;
};

describe('estimateFtp laws', () => {
  it('a uniformly stronger row never gives a lower FTP', () => {
    fc.assert(
      fc.property(row, fc.double({ min: 1, max: 2, noNaN: true }), (blocks, scale) => {
        const base = ftpOf(expand(blocks));
        const stronger = ftpOf(expand(blocks, scale));
        expect(base).toBeDefined();
        expect(stronger!).toBeGreaterThanOrEqual(base!);
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it('never exceeds the best 5-minute power', () => {
    fc.assert(
      fc.property(row, (blocks) => {
        const samples = expand(blocks);
        const best5 = bestMeanPower(powerRuns(samples, []), 300);
        if (best5 === undefined) return;
        expect(ftpOf(samples)!).toBeLessThanOrEqual(Math.round(best5.watts));
      }),
      { seed: SEED + 1, numRuns: NUM_RUNS },
    );
  });

  it('is finite and positive', () => {
    fc.assert(
      fc.property(row, (blocks) => {
        const ftp = ftpOf(expand(blocks));
        expect(Number.isFinite(ftp)).toBe(true);
        expect(ftp!).toBeGreaterThan(0);
      }),
      { seed: SEED + 2, numRuns: NUM_RUNS },
    );
  });
});
