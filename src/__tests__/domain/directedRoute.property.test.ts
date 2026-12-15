// #1476 FR1/FR6 — a reverse start treats the route as reversed end to end.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { directedCoordinates, directedFraction, directedPlaces, directedRoute } from '../../lib/domain/directedRoute';

const coord = fc.record({ lat: fc.double({ min: -60, max: 60, noNaN: true }), lng: fc.double({ min: -170, max: 170, noNaN: true }) });

describe('directedRoute (#1476)', () => {
  it('reversing twice is the identity, and forward leaves the route as it was', () => {
    fc.assert(
      fc.property(fc.array(coord, { minLength: 2, maxLength: 40 }), (coords) => {
        expect(directedCoordinates(directedCoordinates(coords, 'reverse'), 'reverse')).toEqual(coords);
        expect(directedCoordinates(coords, 'forward')).toBe(coords);
        const rev = directedCoordinates(coords, 'reverse');
        expect(rev[0]).toEqual(coords[coords.length - 1]);
        expect(rev[rev.length - 1]).toEqual(coords[0]);
      }),
    );
  });

  it('a place at fraction f forward sits at 1 - f in reverse, and the list stays in rowing order', () => {
    fc.assert(
      fc.property(fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { maxLength: 12 }), (fs) => {
        const places = fs.map((f, i) => ({ name: `p${i}`, fraction: f })).sort((a, b) => a.fraction - b.fraction);
        const rev = directedPlaces(places, 'reverse');
        for (const p of rev) {
          const fwd = places.find((q) => q.name === p.name)!;
          expect(p.fraction).toBeCloseTo(1 - fwd.fraction, 12);
        }
        expect(rev.map((p) => p.fraction)).toEqual([...rev.map((p) => p.fraction)].sort((a, b) => a - b));
        expect(directedPlaces(places, 'forward')).toBe(places);
        expect(directedFraction(0.25, 'reverse')).toBe(0.75);
        expect(directedFraction(0.25, 'forward')).toBe(0.25);
      }),
    );
  });

  it('reverses the route and its land crossings, and keeps forward byte-identical', () => {
    const route = {
      id: 'r',
      name: 'R',
      distance: 1,
      coordinates: [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 1 },
        { lat: 0, lng: 2 },
      ],
      landCrossings: [{ from: { lat: 0, lng: 0.2 }, to: { lat: 0, lng: 0.4 } }],
    };
    expect(directedRoute(route, 'forward')).toBe(route);
    const rev = directedRoute(route, 'reverse');
    expect(rev.coordinates.map((c) => c.lng)).toEqual([2, 1, 0]);
    expect(rev.landCrossings).toEqual([{ from: { lat: 0, lng: 0.4 }, to: { lat: 0, lng: 0.2 } }]);
    expect(rev.name).toBe('R');
  });
});
