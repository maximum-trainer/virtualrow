// #588 AC4 — the sharded mutation run is gated on the whole scope's score.
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain ESM JavaScript script.
import { countMutants, mutationScore } from '../../scripts/mutation-score.mjs';

const report = (...statuses: string[]) => ({ files: { 'a.ts': { mutants: statuses.map((status) => ({ status })) } } });

describe('mutation-score (#588 AC4)', () => {
  it('counts killed and timed-out mutants as detected, survivors and uncovered as not', () => {
    expect(countMutants(report('Killed', 'Timeout', 'Survived', 'NoCoverage', 'Ignored', 'CompileError'))).toEqual({
      detected: 2,
      undetected: 2,
    });
  });

  it('scores the shards together, not as an average of shard scores', () => {
    const small = countMutants(report('Survived', 'Survived', 'Killed')); // 33% alone
    const big = countMutants(report(...Array<string>(9).fill('Killed'), 'Survived')); // 90% alone
    expect(mutationScore([small, big])).toBeCloseTo((10 / 13) * 100, 6);
  });

  it('has no score when nothing was tested', () => {
    expect(mutationScore([])).toBeNull();
    expect(mutationScore([countMutants(report('Ignored'))])).toBeNull();
  });
});
