import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { rowedRouteFraction } from '../lib/domain/rowedRouteFraction';

// the maintainer 21 Dec 2026: the row screen's map shows where the rower is along the
// route in the direction they set off, wherever they started.
describe('rowedRouteFraction', () => {
  const base = { routeM: 2000, startOffsetM: 0, wrap: false, turnAround: false };

  it('is the metres rowed over the route length, from the rower’s own start', () => {
    expect(rowedRouteFraction({ ...base, rowedM: 0 })).toBe(0);
    expect(rowedRouteFraction({ ...base, rowedM: 500 })).toBe(0.25);
  });

  it('stops at the finish on a plain row', () => {
    expect(rowedRouteFraction({ ...base, rowedM: 2600 })).toBe(1);
  });

  it('counts a row begun part-way from where it began', () => {
    expect(rowedRouteFraction({ ...base, startOffsetM: 600, rowedM: 400 })).toBe(0.5);
  });

  it('starts again from the start after each lap of a loop', () => {
    expect(rowedRouteFraction({ ...base, wrap: true, rowedM: 2500 })).toBe(0.25);
  });

  it('comes back along the route after turning at the finish', () => {
    expect(rowedRouteFraction({ ...base, turnAround: true, rowedM: 2500 })).toBe(0.75);
    expect(rowedRouteFraction({ ...base, turnAround: true, rowedM: 4500 })).toBe(0.25);
  });

  it('is 0 with no route length', () => {
    expect(rowedRouteFraction({ ...base, routeM: 0, rowedM: 100 })).toBe(0);
  });

  it('always lies in [0, 1]', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -1e5, max: 1e6, noNaN: true }),
        fc.double({ min: 0, max: 1e4, noNaN: true }),
        fc.double({ min: 0, max: 1e5, noNaN: true }),
        fc.boolean(),
        fc.boolean(),
        (rowedM, startOffsetM, routeM, wrap, turnAround) => {
          const f = rowedRouteFraction({ rowedM, startOffsetM, routeM, wrap, turnAround });
          return f >= 0 && f <= 1;
        },
      ),
    );
  });
});
