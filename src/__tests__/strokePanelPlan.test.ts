import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { bandPath, curvePath, curveYMax, formatMetric, sparkline } from '../lib/ui/strokePanelPlan';
import { parseStrokePanelPrefs, STROKE_PANEL_DEFAULTS } from '../lib/adapters/strokePanelPreferenceStore';

describe('strokePanelPlan (#1607)', () => {
  it('formats each metric for its cell', () => {
    expect(formatMetric('split', 115.34)).toBe('1:55.3');
    expect(formatMetric('power', 212.6)).toBe('213');
    expect(formatMetric('ratio', 2)).toBe('1:2.0');
    expect(formatMetric('driveLength', 1.4)).toBe('1.40');
    expect(formatMetric('strokeDistance', 9.96)).toBe('10.0');
    expect(formatMetric('power', null)).toBe('–');
  });

  it('draws a curve and a closed band inside the box', () => {
    expect(curvePath([0, 50, 100], 100, 50, 100)).toBe('M0 50 L50 25 L100 0');
    expect(curvePath([1], 100, 50, 100)).toBe('');
    const band = bandPath({ mean: [0, 1], lo: [0, 0], hi: [1, 2], strokes: 1 }, 10, 10, 2);
    expect(band.endsWith('Z')).toBe(true);
    expect(curveYMax([1, 2], undefined, [3])).toBeCloseTo(3.15);
  });

  it('property: a sparkline stays inside its box, target line too', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ t: fc.double({ min: 0, max: 100, noNaN: true }), v: fc.double({ min: 60, max: 300, noNaN: true }) }), { minLength: 1, maxLength: 50 }),
        fc.option(fc.double({ min: 60, max: 300, noNaN: true }), { nil: null }),
        fc.boolean(),
        (raw, target, invert) => {
          const points = [...raw].sort((a, b) => a.t - b.t);
          const line = sparkline(points, 0, 100, 200, 40, { invert, target })!;
          const nums = line.path.split(/[ML ]+/).filter(Boolean).map(Number);
          for (let i = 0; i < nums.length; i += 2) {
            expect(nums[i]!).toBeGreaterThanOrEqual(0);
            expect(nums[i]!).toBeLessThanOrEqual(200);
            expect(nums[i + 1]!).toBeGreaterThanOrEqual(0);
            expect(nums[i + 1]!).toBeLessThanOrEqual(40);
          }
          if (target !== null) {
            expect(line.targetY!).toBeGreaterThanOrEqual(0);
            expect(line.targetY!).toBeLessThanOrEqual(40);
          }
        },
      ),
    );
  });

  it('draws a faster split higher', () => {
    const line = sparkline([{ t: 0, v: 120 }, { t: 1, v: 110 }], 0, 1, 10, 10, { invert: true })!;
    const [, y0, , y1] = line.path.split(/[ML ]+/).filter(Boolean).map(Number);
    expect(y1!).toBeLessThan(y0!);
  });
});

describe('strokePanelPreferenceStore (#1607 FR4, #1631)', () => {
  it('folds a phone sheet by default, ignores the old open flag and reads back what was saved', () => {
    expect(parseStrokePanelPrefs(null)).toEqual(STROKE_PANEL_DEFAULTS);
    expect(STROKE_PANEL_DEFAULTS.collapsed).toBe(true);
    expect(STROKE_PANEL_DEFAULTS).not.toHaveProperty('open');
    expect(parseStrokePanelPrefs('{"open":false,"collapsed":false,"tab":"trends","bestBy":"peakForce","window":"all"}')).toEqual({
      collapsed: false,
      tab: 'trends',
      bestBy: 'peakForce',
      window: 'all',
    });
  });

  it('falls back field by field on junk', () => {
    expect(parseStrokePanelPrefs('not json')).toEqual(STROKE_PANEL_DEFAULTS);
    expect(parseStrokePanelPrefs('{"collapsed":"yes","tab":"x"}')).toEqual(STROKE_PANEL_DEFAULTS);
    expect(parseStrokePanelPrefs('[1]')).toEqual(STROKE_PANEL_DEFAULTS);
  });
});
