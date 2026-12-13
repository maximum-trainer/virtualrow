import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  MAX_TOWPATH_FIGURES,
  planTowpathFigures,
  stepTowpathFigure,
  stepTowpathFigures,
  type TowpathFigure,
  type TowpathLookup,
} from '../towpathFigures';

/** A towpath on the right bank from 200 m to 800 m; none on the left. */
const partial: TowpathLookup = (s, side) => (side === 'right' && s >= 200 && s <= 800 ? { offsetMeters: 24, kind: 'foot' } : null);
const both: TowpathLookup = () => ({ offsetMeters: 20, kind: 'cycle' });
const none: TowpathLookup = () => null;

describe('planTowpathFigures (#1146 FR3)', () => {
  it('puts nobody on a route without a towpath', () => {
    expect(planTowpathFigures(5000, 'r', none)).toEqual([]);
    expect(planTowpathFigures(0, 'r', both)).toEqual([]);
  });

  it('puts people only where a bank has a path', () => {
    const figures = planTowpathFigures(1000, 'route-a', partial);
    expect(figures.length).toBeGreaterThan(0);
    for (const f of figures) {
      expect(f.side).toBe('right');
      expect(partial(f.s, f.side)).not.toBeNull();
    }
  });

  it('puts mostly cyclists on a cycleway and walkers and runners on a footpath', () => {
    const bikes = planTowpathFigures(20_000, 'cycle-route', both);
    const share = bikes.filter((f) => f.kind === 'cyclist').length / bikes.length;
    expect(share).toBeGreaterThan(0.35);
    const foot = planTowpathFigures(20_000, 'foot-route', () => ({ offsetMeters: 20, kind: 'foot' }));
    expect(foot.some((f) => f.kind === 'runner')).toBe(true);
    expect(foot.filter((f) => f.kind === 'cyclist').length).toBeLessThan(foot.length / 3);
  });

  it('Law: the same route key always gives the same people, never more than the cap', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 12 }), fc.double({ min: 0, max: 60_000, noNaN: true }), (key, len) => {
        const a = planTowpathFigures(len, key, both);
        expect(planTowpathFigures(len, key, both)).toEqual(a);
        expect(a.length).toBeLessThanOrEqual(MAX_TOWPATH_FIGURES);
      }),
    );
  });
});

describe('stepTowpathFigure', () => {
  const walker = (s: number, direction: 1 | -1): TowpathFigure => ({ kind: 'walker', side: 'right', s, direction, phase: 0, lane: 0 });

  it('walks along the path at walking pace', () => {
    const f = stepTowpathFigure(walker(500, 1), 2, 1000, partial);
    expect(f.s).toBeCloseTo(502.7, 1);
    expect(f.phase).toBeGreaterThan(0);
  });

  it('turns back at the end of the path', () => {
    const f = stepTowpathFigure(walker(799.5, 1), 1, 1000, partial);
    expect(f.direction).toBe(-1);
    expect(f.s).toBe(799.5);
  });

  it('Law: however long it walks, a figure stays on its path', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 200, max: 800, noNaN: true }),
        fc.constantFrom<1 | -1>(1, -1),
        fc.array(fc.double({ min: 0, max: 0.5, noNaN: true }), { maxLength: 200 }),
        (s, dir, dts) => {
          const figures = [walker(s, dir), { ...walker(s, dir), kind: 'cyclist' as const }];
          for (const dt of dts) stepTowpathFigures(figures, dt, 1000, partial);
          for (const f of figures) expect(partial(f.s, f.side)).not.toBeNull();
        },
      ),
    );
  });

  it('a figure with a range paces inside it, path or no path (#1146 FR7)', () => {
    const f: TowpathFigure = { kind: 'carrier', side: 'left', s: 19.9, direction: 1, phase: 0, lane: 0, range: [0, 20], anchor: { d: -12, y: 0.4 } };
    for (let i = 0; i < 100; i++) stepTowpathFigure(f, 0.25, 1000, none);
    expect(f.s).toBeGreaterThanOrEqual(0);
    expect(f.s).toBeLessThanOrEqual(20);
  });

  it('a stander stays put but keeps moving its arms', () => {
    const f: TowpathFigure = { kind: 'stander', side: 'left', s: 10, direction: 1, phase: 0, lane: 0 };
    stepTowpathFigure(f, 1, 1000, both);
    expect(f.s).toBe(10);
    expect(f.phase).toBeCloseTo(0.25);
  });
});
