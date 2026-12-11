import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { OverpassElement } from '../lib/adapters/routeEnrichmentService';
import { CLUB_MAX_OFFSET_METERS, isRowingFeature, projectOntoPolyline, rowingClubsAlong } from '../lib/utils/rowingClubs';

const LAT0 = 42.37;
const LNG0 = -71.12;
const M = 111_320;
const lngPerM = 1 / (M * Math.cos((LAT0 * Math.PI) / 180));
// 2 km due north.
const route = [
  { lat: LAT0, lng: LNG0 },
  { lat: LAT0 + 2000 / M, lng: LNG0 },
];
const club = (name: string, northM: number, eastM: number, sport = 'rowing', type = 'node'): OverpassElement =>
  type === 'node'
    ? { type, tags: { sport, name }, lat: LAT0 + northM / M, lon: LNG0 + eastM * lngPerM }
    : {
        type,
        tags: { sport, name, building: 'yes' },
        geometry: [
          { lat: LAT0 + (northM - 10) / M, lon: LNG0 + (eastM - 10) * lngPerM },
          { lat: LAT0 + (northM + 10) / M, lon: LNG0 + (eastM + 10) * lngPerM },
        ],
      };

describe('rowing clubs from OSM (#1146 FR6, FR7)', () => {
  it('reads sport=rowing, alone or in a list', () => {
    expect(isRowingFeature({ sport: 'rowing' })).toBe(true);
    expect(isRowingFeature({ sport: 'canoe; Rowing' })).toBe(true);
    expect(isRowingFeature({ sport: 'tennis' })).toBe(false);
    expect(isRowingFeature(undefined)).toBe(false);
  });

  it('places a named club on the route: metres along, the bank, the offset', () => {
    const [c] = rowingClubsAlong(route, [club('Newell Boat House', 40, 60, 'rowing', 'way')]);
    expect(c?.name).toBe('Newell Boat House');
    expect(c?.alongMeters).toBeCloseTo(40, -1);
    expect(c?.side).toBe('right');
    expect(c?.offsetMeters).toBeCloseTo(60, -1);
  });

  it('a club west of a north-running route is on the left bank', () => {
    expect(rowingClubsAlong(route, [club('Weld', 900, -45)])[0]?.side).toBe('left');
  });

  it('skips unnamed, far-off and non-rowing features, and keeps one per name in route order', () => {
    const clubs = rowingClubsAlong(route, [
      club('', 100, 30),
      club('Far Club', 100, CLUB_MAX_OFFSET_METERS + 200),
      club('Tennis', 100, 30, 'tennis'),
      club('B Club', 1500, 50),
      club('A Club', 300, 80),
      club('A Club', 310, 40, 'rowing', 'way'),
    ]);
    expect(clubs.map((c) => c.name)).toEqual(['A Club', 'B Club']);
    expect(clubs[0]?.offsetMeters).toBeCloseTo(40, -1);
  });

  it('is empty for a route too short to place on', () => {
    expect(rowingClubsAlong(route.slice(0, 1), [club('X', 0, 0)])).toEqual([]);
  });

  it('Law: the foot of a point is within the polyline, and |offset| is its distance from the line', () => {
    fc.assert(
      fc.property(fc.double({ min: -100, max: 1100, noNaN: true }), fc.double({ min: -300, max: 300, noNaN: true }), (y, x) => {
        const { along, offset } = projectOntoPolyline([{ x: 0, y: 0 }, { x: 0, y: 1000 }], { x, y });
        expect(along).toBeGreaterThanOrEqual(0);
        expect(along).toBeLessThanOrEqual(1000);
        if (y >= 0 && y <= 1000) {
          expect(Math.abs(offset)).toBeCloseTo(Math.abs(x), 6);
          // Heading north, west (−x) is left (+).
          if (x !== 0) expect(Math.sign(offset)).toBe(-Math.sign(x));
        }
      }),
    );
  });
});
