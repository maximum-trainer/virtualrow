import { describe, expect, it } from 'vitest';
import { runSteps } from '../lib/utils/steps';

describe('runSteps', () => {
  it('runs every stage in order and gives what the last one returns', () => {
    const done: number[] = [];
    function* work() {
      done.push(1);
      yield;
      done.push(2);
      return 'laid';
    }
    expect(runSteps(work())).toBe('laid');
    expect(done).toEqual([1, 2]);
  });
});
