import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  ForceCurveRecorder,
  forceCurveSidecar,
  meanShape,
  techniqueByInterval,
  trailingIntensity,
} from '../../lib/domain/forceCurveTechnique';
import { FORCE_CURVE_POINT_METRES } from '../../lib/domain/forceCurveGeometry';
import type { ForceCurveStroke, IntervalBoundary } from '../../lib/types/index';

const LATE = [0, 10, 20, 30, 40, 50, 60, 80, 60, 40, 0];
const EARLY = [0, 80, 70, 60, 50, 40, 30, 20, 10, 5, 0];

const stroke = (t: number, curve: number[] = LATE): ForceCurveStroke => ({ t, distance: t * 4, curve });

describe('techniqueByInterval (#1137 FR4)', () => {
  it('is empty with no strokes', () => {
    expect(techniqueByInterval([])).toEqual([]);
  });

  it('summarises a free row as one "Whole row" group', () => {
    const out = techniqueByInterval([stroke(1), stroke(3), stroke(5)]);
    expect(out).toHaveLength(1);
    expect(out[0]?.label).toBe('Whole row');
    expect(out[0]?.strokeCount).toBe(3);
  });

  it('AC: 20 strokes peaking at 70% give the "peak force late" note', () => {
    const at70 = [0, 10, 20, 30, 40, 50, 60, 100, 50, 20, 0]; // peak index 7 of 10 → 0.7
    const out = techniqueByInterval(Array.from({ length: 20 }, (_, i) => stroke(i * 2.5, at70)));
    expect(out[0]?.meanPeakPosition).toBeCloseTo(0.7, 6);
    expect(out[0]?.notes.some((n) => n.startsWith('Peak force late'))).toBe(true);
  });

  it('splits work intervals at boundaries and leaves rest out', () => {
    const boundaries: IntervalBoundary[] = [
      { time: 10, distance: 40, intensity: 'active' },
      { time: 20, distance: 45, intensity: 'rest' },
    ];
    const strokes = [stroke(2, EARLY), stroke(8, EARLY), stroke(15), stroke(25), stroke(28)];
    const out = techniqueByInterval(strokes, boundaries);
    expect(out.map((g) => [g.label, g.strokeCount])).toEqual([
      ['Interval 1', 2],
      ['Interval 2', 2],
    ]);
    expect(out[0]?.notes.some((n) => n.startsWith('Peak force late'))).toBe(false);
    expect(out[1]?.notes.some((n) => n.startsWith('Peak force late'))).toBe(true);
  });

  it('drops strokes after a completed plan', () => {
    const boundaries: IntervalBoundary[] = [{ time: 10, distance: 40, intensity: 'active' }];
    const out = techniqueByInterval([stroke(5), stroke(12)], boundaries, 'rest');
    expect(out).toHaveLength(1);
    expect(out[0]?.strokeCount).toBe(1);
  });

  it('law: groups never hold more strokes than were recorded, and a free row holds them all', () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0, max: 600, noNaN: true }), { maxLength: 60 }),
        fc.array(
          fc.record({
            time: fc.double({ min: 0, max: 600, noNaN: true }),
            distance: fc.constant(0),
            intensity: fc.constantFrom<'active' | 'rest'>('active', 'rest'),
          }),
          { maxLength: 8 },
        ),
        (times, boundaries) => {
          const strokes = times.map((t) => stroke(t));
          const grouped = techniqueByInterval(strokes, boundaries);
          const total = grouped.reduce((n, g) => n + g.strokeCount, 0);
          expect(total).toBeLessThanOrEqual(strokes.length);
          const free = techniqueByInterval(strokes);
          expect(free.reduce((n, g) => n + g.strokeCount, 0)).toBe(strokes.length);
        },
      ),
    );
  });
});

describe('trailingIntensity', () => {
  it('reads the final workout progress', () => {
    expect(trailingIntensity(undefined)).toBe('active');
    expect(trailingIntensity({ isComplete: true, currentSegment: { type: 'work' } })).toBe('rest');
    expect(trailingIntensity({ isComplete: false, currentSegment: { type: 'rest' } })).toBe('rest');
    expect(trailingIntensity({ isComplete: false, currentSegment: { type: 'interval' } })).toBe('active');
  });
});

describe('ForceCurveRecorder', () => {
  it('records each curve once, by identity, and copies it', () => {
    const r = new ForceCurveRecorder();
    const a = [1, 5, 2];
    expect(r.record(a, 1, 4)).toBe(true);
    expect(r.record(a, 1.25, 5)).toBe(false); // same frame's curve repeated
    expect(r.record(undefined, 1.5, 6)).toBe(false);
    expect(r.record([1, 6, 2], 3, 12)).toBe(true);
    expect(r.getStrokes()).toEqual([
      { t: 1, distance: 4, curve: [1, 5, 2] },
      { t: 3, distance: 12, curve: [1, 6, 2] },
    ]);
    expect(r.getStrokes()[0]?.curve).not.toBe(a);
    r.reset();
    expect(r.getStrokes()).toEqual([]);
  });
});

describe('forceCurveSidecar (#1137 FR5)', () => {
  it('names its format and keeps every stroke and point', () => {
    const sidecar = forceCurveSidecar('abc', new Date('2026-12-12T10:00:00Z'), [
      { t: 2.501, distance: 10.04, curve: [0, 123.456, 0] },
      { t: 5, distance: 20, curve: [0, 1, 2, 1, 0] },
    ]);
    expect(sidecar.format).toBe('virtualrow-force-curves');
    expect(sidecar.version).toBe(1);
    expect(sidecar.startTime).toBe('2026-12-12T10:00:00.000Z');
    expect(sidecar.strokes).toEqual([
      { t: 2.5, distance: 10, curve: [0, 123.5, 0] },
      { t: 5, distance: 20, curve: [0, 1, 2, 1, 0] },
    ]);
    expect(JSON.parse(JSON.stringify(sidecar))).toEqual(sidecar);
  });
});

describe('meanShape (#1109 FR2/FR3)', () => {
  it('averages each shape measure over the strokes, peak metres only when every stroke knows it', () => {
    const a = { ...stroke(1, [0, 100, 50, 0]), axis: 'distance' as const };
    const b = { ...stroke(2, [0, 50, 100, 0]), axis: 'distance' as const };
    const shape = meanShape([a, b])!;
    expect(shape.peakPosition).toBeCloseTo(0.5, 9); // 0 and 1 of the two-point drives
    expect(shape.peakPositionMetres).toBeCloseTo(FORCE_CURVE_POINT_METRES / 2, 9);
    expect(meanShape([a, stroke(3, [0, 100, 50, 0])])?.peakPositionMetres).toBeUndefined();
    expect(meanShape([stroke(4, [0, 0])])).toBeNull();
  });

  it('rides on each interval summary', () => {
    expect(techniqueByInterval([stroke(1), stroke(2)])[0]?.shape?.peakForce).toBe(80);
  });
});
