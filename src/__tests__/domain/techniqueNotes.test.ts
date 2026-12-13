import { describe, it, expect } from 'vitest';
import { techniqueNotes, peakPositionHistogram } from '../../lib/domain/techniqueNotes';

const earlyPeakCurve = [0, 20, 40, 80, 60, 40, 30, 20, 10, 5, 0];
const latePeakCurve = [0, 10, 20, 30, 40, 50, 60, 80, 60, 40, 0];

describe('techniqueNotes', () => {
  it('fires the "peak force late" note when peak is at ≥ 60%', () => {
    const notes = techniqueNotes({
      meanCurve: latePeakCurve,
      consistencyRms: 1,
      peakPositionHistogram: [],
    });
    expect(notes.some((n) => n.startsWith('Peak force late'))).toBe(true);
  });

  it('does not fire the late-peak note when peak is early', () => {
    const notes = techniqueNotes({
      meanCurve: earlyPeakCurve,
      consistencyRms: 1,
      peakPositionHistogram: [],
    });
    expect(notes.some((n) => n.startsWith('Peak force late'))).toBe(false);
  });

  it('fires the ragged-pull note on a multi-hump curve', () => {
    const multiHump = [0, 20, 10, 25, 10, 15, 5, 20, 2, 0];
    const notes = techniqueNotes({
      meanCurve: multiHump,
      consistencyRms: 0,
      peakPositionHistogram: [],
    });
    expect(notes.some((n) => n.startsWith('Ragged pull'))).toBe(true);
  });

  it('fires the low-consistency note at > 20% of the peak force', () => {
    const notes = techniqueNotes({
      meanCurve: [0, 100, 0],
      consistencyRms: 25,
      peakPositionHistogram: [],
    });
    expect(notes.some((n) => n.startsWith('Strokes vary'))).toBe(true);
  });

  it('AC: 20 strokes with peak at 70% produce the "peak force late" note', () => {
    const notes = techniqueNotes({
      meanCurve: latePeakCurve,
      consistencyRms: 1,
      peakPositionHistogram: [],
    });
    expect(notes).toContain('Peak force late: drive with the legs first, then swing the back.');
  });
});

describe('peakPositionHistogram', () => {
  it('bins values into 10% bands', () => {
    const h = peakPositionHistogram([0.05, 0.15, 0.95, 1]);
    expect(h[0]).toBe(1);
    expect(h[1]).toBe(1);
    expect(h[9]).toBe(2);
  });

  it('handles out-of-range peaks safely', () => {
    const h = peakPositionHistogram([-1, 2]);
    expect(h[0]).toBe(1);
    expect(h[9]).toBe(1);
  });
});
