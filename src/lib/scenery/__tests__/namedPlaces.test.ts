import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { CAPTION_AHEAD_M, CAPTION_BEHIND_M, captionAt, namedPlacesForRoute, type NamedPlace } from '../namedPlaces';

const coordinates = [
  { lat: 42.36, lng: -71.12 },
  { lat: 42.37, lng: -71.12 },
  { lat: 42.38, lng: -71.12 },
];

describe('namedPlacesForRoute (#1146 FR6)', () => {
  it('names the bridges and the clubs, in route order, each name once', () => {
    const places = namedPlacesForRoute({
      coordinates,
      routeMeters: 2000,
      crossings: [
        { progress: 0.75, kind: 'foot', name: 'Weeks Footbridge' },
        { progress: 0.25, kind: 'road' },
        { progress: 0.9, kind: 'road', name: 'Weeks Footbridge' },
      ],
      rowingClubs: [
        { name: 'Newell Boat House', alongMeters: 200, side: 'right', offsetMeters: 40, lat: 42.3618, lng: -71.1195 },
        { name: 'Weeks Footbridge', alongMeters: 1900, side: 'left', offsetMeters: 10, lat: 42.379, lng: -71.12 },
      ],
    });
    expect(places.map((p) => [p.name, p.kind])).toEqual([
      ['Newell Boat House', 'club'],
      ['Weeks Footbridge', 'bridge'],
    ]);
    expect(places[0]?.fraction).toBeCloseTo(0.1);
    // A bridge is labelled on the route line at its crossing.
    expect(places[1]?.lat).toBeCloseTo(42.375, 6);
  });

  it('is empty without names', () => {
    expect(namedPlacesForRoute({ coordinates, routeMeters: 2000, crossings: [{ progress: 0.5, kind: 'road' }] })).toEqual([]);
    expect(namedPlacesForRoute({ coordinates: [], routeMeters: 2000, crossings: [{ progress: 0.5, kind: 'road', name: 'X' }] })).toEqual([]);
  });
});

describe('captionAt', () => {
  const places: NamedPlace[] = [
    { name: 'A Bridge', kind: 'bridge', fraction: 0.25, lat: 0, lng: 0 },
    { name: 'B Club', kind: 'club', fraction: 0.3, lat: 0, lng: 0 },
  ];

  it('Scenario: the caption fades in as the rower nears a named bridge, and goes once past it', () => {
    expect(captionAt(places, 0.1, 2000)).toBeNull(); // 300 m short
    expect(captionAt(places, 0.2, 2000)?.name).toBe('A Bridge'); // 100 m short
    expect(captionAt(places, 0.26, 2000)?.name).toBe('A Bridge'); // 20 m past, B 80 m ahead
    expect(captionAt(places, 0.29, 2000)?.name).toBe('B Club');
    expect(captionAt(places, 0.4, 2000)).toBeNull();
  });

  it('Law: a caption is only ever for a place within the window', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 100, max: 20_000, noNaN: true }), (f, len) => {
        const shown = captionAt(places, f, len);
        if (shown) {
          const ahead = (shown.fraction - f) * len;
          expect(ahead).toBeLessThanOrEqual(CAPTION_AHEAD_M + 1e-6);
          expect(ahead).toBeGreaterThanOrEqual(-CAPTION_BEHIND_M - 1e-6);
        }
      }),
    );
  });

  it('shows nothing on a route with no length', () => {
    expect(captionAt(places, 0.25, 0)).toBeNull();
  });
});
