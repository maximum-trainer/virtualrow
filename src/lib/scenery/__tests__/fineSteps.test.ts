import { describe, expect, it } from 'vitest';
import { FINE_NEAR_M, FINE_STEP_M, fineStepsOf } from '../fineSteps';

describe('fineStepsOf', () => {
  it('cuts a cell into whole steps of about the tier’s length, never none', () => {
    expect(fineStepsOf(16, 'high')).toBe(8);
    expect(fineStepsOf(16, 'medium')).toBe(4);
    expect(fineStepsOf(30, 'medium')).toBe(8);
    expect(fineStepsOf(1, 'basic')).toBe(1);
  });

  it('keeps its short steps further out the higher the tier, and has none to lengthen where they are long', () => {
    expect(FINE_NEAR_M.high).toBeLessThan(FINE_NEAR_M['extra-high']);
    expect(FINE_NEAR_M['extra-high']).toBeLessThan(FINE_NEAR_M.ultra);
    for (const tier of ['basic', 'low', 'medium'] as const) expect(FINE_NEAR_M[tier]).toBe(Infinity);
  });

  it('ends its short steps close to the bank where triangles are scarce', () => {
    // On course 14 this took the worst view's land from 83k to 57k triangles on extra-high.
    expect(FINE_NEAR_M.high).toBeLessThanOrEqual(20);
    expect(FINE_NEAR_M['extra-high']).toBeLessThanOrEqual(30);
  });

  it('is no finer on a lower tier', () => {
    expect(FINE_STEP_M.low).toBeGreaterThanOrEqual(FINE_STEP_M.medium);
    expect(FINE_STEP_M.medium).toBeGreaterThanOrEqual(FINE_STEP_M.high);
    expect(FINE_STEP_M.high).toBeGreaterThanOrEqual(FINE_STEP_M.ultra);
  });
});
