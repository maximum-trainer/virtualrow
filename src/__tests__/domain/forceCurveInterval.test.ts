import { describe, it, expect } from 'vitest';
import { summariseForceCurves } from '../../lib/domain/forceCurveInterval';
import { techniqueNotes } from '../../lib/domain/techniqueNotes';

describe('summariseForceCurves', () => {
  it('returns an empty summary on no strokes', () => {
    const s = summariseForceCurves([]);
    expect(s.meanCurve).toEqual([]);
    expect(s.consistencyRms).toBe(0);
    expect(s.peakPositionHistogram).toHaveLength(10);
  });

  it('consistency is 0 for identical strokes', () => {
    const stroke = [0, 20, 40, 80, 40, 20, 0];
    const s = summariseForceCurves([stroke, stroke, stroke]);
    expect(s.consistencyRms).toBeCloseTo(0, 6);
  });

  it('consistency rises for varied strokes', () => {
    const a = [0, 100, 0];
    const b = [0, 0, 100];
    const s = summariseForceCurves([a, b]);
    expect(s.consistencyRms).toBeGreaterThan(10);
  });

  it('AC: 20 late-peak strokes produce the "peak force late" note', () => {
    const latePeak = [0, 10, 20, 30, 40, 50, 60, 80, 60, 40, 0];
    const strokes = Array.from({ length: 20 }, () => latePeak);
    const s = summariseForceCurves(strokes);
    const notes = techniqueNotes(s);
    expect(notes).toContain('Peak force late: drive with the legs first, then swing the back.');
  });
});
